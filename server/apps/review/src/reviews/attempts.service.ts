/**
 * 作答的创建、详情、提示与历史：读侧薄，写侧只负责落库与幂等，
 * 出题交给 worker（异步、可重试），判定交给 JudgingService（同步可判就直接返回）。
 */
import { Inject, Injectable } from '@nestjs/common'
import { EVENT_BUS, EventBus, makeEnvelope } from '@server/bus'
import { ProblemError, newId } from '@server/http'
import { EVENT_TYPES } from '@learna/contracts'
import type { ReviewAttemptStatus, ReviewAttemptView } from '@learna/contracts'
import { PrismaService } from '../prisma/prisma.module'
import { JudgingService } from './judging.service'
import { ReviewImagesService } from './review-images.service'
import { GenerationWorker } from './generation-worker.service'

const HISTORY_DEFAULT_LIMIT = 20

@Injectable()
export class AttemptsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly judging: JudgingService,
    private readonly images: ReviewImagesService,
    @Inject(EVENT_BUS) private readonly bus: EventBus,
    private readonly worker: GenerationWorker,
  ) {}

  /** 创建作答：只允许对「今日计划内」的调度项发起，生成异步跑到 READY。 */
  async create(childId: string, scheduleId: string, idempotencyKey: string | undefined) {
    const requestKey = idempotencyKey?.trim()
    if (!requestKey) {
      throw new ProblemError(400, 'REVIEW_IDEMPOTENCY_KEY_REQUIRED', '需要提供 Idempotency-Key')
    }
    const schedule = await this.prisma.reviewSchedule.findFirst({ where: { id: scheduleId, childId } })
    if (!schedule) {
      throw new ProblemError(404, 'REVIEW_SCHEDULE_NOT_FOUND', '复习项不存在')
    }
    if (schedule.status !== 'SCHEDULED_TODAY' && schedule.status !== 'COMPLETED_TODAY') {
      // 没排进今天就不许作答：否则「每日上限」形同虚设。
      throw new ProblemError(409, 'REVIEW_SCHEDULE_NOT_PLANNED', '该复习项今日未排入计划')
    }

    const requestHash = hashOf(scheduleId)
    const existing = await this.prisma.reviewAttempt.findFirst({ where: { childId, requestKey } })
    if (existing) {
      if (existing.requestHash !== requestHash) {
        throw new ProblemError(409, 'REVIEW_IDEMPOTENCY_CONFLICT', '同一幂等键的请求内容不一致')
      }
      await this.worker.kick(existing.id)
      return { attemptId: existing.id, status: existing.status as ReviewAttemptStatus }
    }
    if (!schedule.knowledgePoint) {
      throw new ProblemError(409, 'REVIEW_KNOWLEDGE_POINT_PENDING', '知识点尚未识别，可以先复习原题')
    }

    const attemptId = newId()
    try {
      await this.prisma.reviewAttempt.create({
        data: {
          id: attemptId,
          scheduleId,
          childId,
          mistakeId: schedule.mistakeId,
          status: 'GENERATING',
          requestKey,
          requestHash,
          // 主要复习知识点在建作答时就定下，出题与后续掌握度更新都用它（AC-063）
          mainKnowledgePoint: schedule.knowledgePoint ?? undefined,
          // 原题题干与来源随作答存档：作答页「对照原题」不该每次回查调度
          sourceQuestion: schedule.sourceQuestion,
          sourceRef: (schedule.sourceRef ?? undefined) as never,
        },
      })
    } catch (error) {
      // 并发重试撞唯一键：后到者回读既有作答（与收录、建报告同处理）。
      if (isUniqueViolation(error)) {
        const raced = await this.prisma.reviewAttempt.findFirst({ where: { childId, requestKey } })
        if (raced) {
          if (raced.requestHash !== requestHash) {
            throw new ProblemError(409, 'REVIEW_IDEMPOTENCY_CONFLICT', '同一幂等键的请求内容不一致')
          }
          return { attemptId: raced.id, status: raced.status as ReviewAttemptStatus }
        }
      }
      throw error
    }

    // 提交后再启动生成：任务已持久化，进程崩溃也能靠领取超时恢复。
    await this.worker.kick(attemptId)
    return { attemptId, status: 'GENERATING' as ReviewAttemptStatus }
  }

  async get(childId: string, attemptId: string): Promise<ReviewAttemptView> {
    const attempt = await this.prisma.reviewAttempt.findFirst({ where: { id: attemptId, childId } })
    if (!attempt) {
      throw new ProblemError(404, 'REVIEW_ATTEMPT_NOT_FOUND', '作答不存在')
    }
    // 作答照片走短时效签名：详情每次都是新地址，过期由前端重新拉详情换取。
    const answerImageUrl = attempt.answerImageId
      ? await this.images.signedUrlOf(childId, attempt.answerImageId)
      : null
    return toAttemptView(attempt, answerImageUrl)
  }

  /** 提示：提交前首次调用记 hintUsed（AC-062），重复调用不再记、也不改题干。 */
  async hint(childId: string, attemptId: string) {
    const attempt = await this.prisma.reviewAttempt.findFirst({ where: { id: attemptId, childId } })
    if (!attempt) {
      throw new ProblemError(404, 'REVIEW_ATTEMPT_NOT_FOUND', '作答不存在')
    }
    if (attempt.status === 'JUDGING' || attempt.status === 'JUDGED' || attempt.status === 'INVALIDATED') {
      throw new ProblemError(409, 'REVIEW_ATTEMPT_ALREADY_SUBMITTED', '已提交作答，不能再取提示')
    }
    if (!attempt.hint) {
      // 题还没生成出来时给不出提示：让前端继续轮询，而不是返回空提示。
      throw new ProblemError(409, 'REVIEW_ATTEMPT_NOT_READY', '题目还在生成，请稍等')
    }
    if (!attempt.hintUsed) {
      await this.prisma.reviewAttempt.update({ where: { id: attemptId }, data: { hintUsed: true } })
      // 只在「首次」发事件：重复调用不代表又看了一次提示（AC-062 的样本口径）。
      await this.bus.publish(
        makeEnvelope({
          eventType: EVENT_TYPES.reviewHintProvided,
          actor: { type: 'SCHEDULER', id: 'review-hint' },
          traceId: newId(),
          childId,
          payload: {
            attemptId,
            scheduleId: attempt.scheduleId ?? '',
            childId,
            mistakeId: attempt.mistakeId,
          },
        }),
      )
    }
    return { hint: attempt.hint, hintUsed: true }
  }

  /** 提交作答：文本或图片二选一；同步判定可直接返回结果。 */
  async submit(childId: string, attemptId: string, body: unknown, idempotencyKey: string | undefined) {
    const submissionKey = idempotencyKey?.trim()
    if (!submissionKey) {
      throw new ProblemError(400, 'REVIEW_IDEMPOTENCY_KEY_REQUIRED', '需要提供 Idempotency-Key')
    }
    const input = parseSubmission(body)
    const attempt = await this.prisma.reviewAttempt.findFirst({ where: { id: attemptId, childId } })
    if (!attempt) {
      throw new ProblemError(404, 'REVIEW_ATTEMPT_NOT_FOUND', '作答不存在')
    }

    const submissionHash = hashOf(`${input.text ?? ''}|${input.imageId ?? ''}`)
    // 同一提交键重放：返回当前进度，不重复判定。
    if (attempt.submissionKey === submissionKey) {
      if (attempt.submissionHash !== submissionHash) {
        throw new ProblemError(409, 'REVIEW_IDEMPOTENCY_CONFLICT', '同一幂等键的请求内容不一致')
      }
      return this.submitResponse(attemptId)
    }
    if (attempt.status === 'JUDGING' || attempt.status === 'JUDGED' || attempt.status === 'INVALIDATED') {
      throw new ProblemError(409, 'REVIEW_ATTEMPT_ALREADY_SUBMITTED', '这份作答已经提交过了')
    }
    if (attempt.status !== 'READY') {
      throw new ProblemError(409, 'REVIEW_ATTEMPT_NOT_READY', '题目还没准备好，请稍后再作答')
    }
    if (input.imageId && !(await this.imageBelongsTo(childId, input.imageId))) {
      throw new ProblemError(400, 'REVIEW_IMAGE_INVALID', '图片不存在或不属于该孩子')
    }

    // 先抢占（条件更新），避免并发双击造成两次判定与两条进度。
    const claimed = await this.prisma.reviewAttempt.updateMany({
      where: { id: attemptId, status: 'READY', submissionKey: null },
      data: {
        status: input.imageId ? 'JUDGING' : 'JUDGING',
        answerText: input.text ?? null,
        answerImageId: input.imageId ?? null,
        submissionKey,
        submissionHash,
        submittedAt: new Date(),
      },
    })
    if (!claimed.count) {
      return this.submitResponse(attemptId)
    }

    await this.judging.judgeAttempt(attemptId)
    return this.submitResponse(attemptId)
  }

  /** 作答历史：新到旧，游标分页。 */
  async history(childId: string, scheduleId: string, cursor: string | undefined, limitRaw: string | undefined) {
    const schedule = await this.prisma.reviewSchedule.findFirst({ where: { id: scheduleId, childId } })
    if (!schedule) {
      throw new ProblemError(404, 'REVIEW_SCHEDULE_NOT_FOUND', '复习项不存在')
    }
    const limit = clampLimit(limitRaw)
    const rows = await this.prisma.reviewAttempt.findMany({
      where: { scheduleId, childId, ...(cursor ? { id: { lt: cursor } } : {}) },
      orderBy: { id: 'desc' },
      take: limit + 1,
    })
    const page = rows.slice(0, limit)
    return {
      items: page.map((row) => ({
        attemptId: row.id,
        result: (row.result as ReviewAttemptView['result']) ?? null,
        hintUsed: row.hintUsed,
        attemptAt: (row.submittedAt ?? row.createdAt).toISOString(),
      })),
      nextCursor: rows.length > limit ? page[page.length - 1].id : null,
    }
  }

  private async submitResponse(attemptId: string) {
    const current = await this.prisma.reviewAttempt.findUnique({ where: { id: attemptId } })
    return {
      attemptId,
      status: (current?.status ?? 'JUDGING') as ReviewAttemptStatus,
      result: (current?.result as 'CORRECT' | 'WRONG' | 'UNDETERMINED' | null) ?? null,
      explanation: current?.result === 'WRONG' ? (current.explanation ?? null) : null,
    }
  }

  private async imageBelongsTo(childId: string, imageId: string): Promise<boolean> {
    const image = await this.prisma.reviewImage.findFirst({ where: { id: imageId, childId } })
    return Boolean(image)
  }
}

/** 视图映射：标准答案不下发（只在服务端判定用），讲解按「判定后可见」放行。 */
export function toAttemptView(
  attempt: {
    id: string
    scheduleId: string | null
    mistakeId: string
    childId: string
    status: string
    question: string | null
    questionDiagram: unknown
    judgeable: boolean
    mainKnowledgePoint: unknown
    knowledgePointInvalidatedAt: Date | null
    /** 原题题干与来源：作答页「对照原题」用，举一反三也靠它 */
    sourceQuestion: string | null
    sourceRef: unknown
    hint: string | null
    hintUsed: boolean
    result: string | null
    explanation: string | null
    judgingMode: string | null
    errorCode: string | null
    answerImageId: string | null
    createdAt: Date
    submittedAt: Date | null
    judgedAt: Date | null
  },
  answerImageUrl: string | null,
): ReviewAttemptView {
  // 讲解是「答错后」的补偿：答对或判不了都不下发，免得变成「先看答案再作答」。
  const showExplanation = attempt.status === 'JUDGED' && attempt.result === 'WRONG'
  return {
    attemptId: attempt.id,
    scheduleId: attempt.scheduleId ?? '',
    mistakeId: attempt.mistakeId,
    childId: attempt.childId,
    status: attempt.status as ReviewAttemptStatus,
    question: attempt.question,
    questionDiagram: (attempt.questionDiagram as ReviewAttemptView['questionDiagram']) ?? null,
    judgeable: attempt.judgeable,
    mainKnowledgePoint: attempt.knowledgePointInvalidatedAt ? null : (attempt.mainKnowledgePoint as ReviewAttemptView['mainKnowledgePoint']) ?? null,
    sourceRef: (attempt.sourceRef as ReviewAttemptView['sourceRef']) ?? null,
    sourceQuestion: attempt.sourceQuestion,
    hint: attempt.hint,
    hintUsed: attempt.hintUsed,
    result: (attempt.result as ReviewAttemptView['result']) ?? null,
    explanation: showExplanation ? attempt.explanation : null,
    judgingMode: (attempt.judgingMode as ReviewAttemptView['judgingMode']) ?? null,
    errorCode: attempt.errorCode,
    answerImageUrl,
    createdAt: attempt.createdAt.toISOString(),
    submittedAt: attempt.submittedAt?.toISOString() ?? null,
    judgedAt: attempt.judgedAt?.toISOString() ?? null,
  }
}

function parseSubmission(body: unknown): { text?: string; imageId?: string } {
  if (!body || typeof body !== 'object') {
    throw new ProblemError(400, 'REVIEW_ANSWER_REQUIRED', '请提供文字作答或作答照片')
  }
  const fields = body as Record<string, unknown>
  const text = typeof fields.text === 'string' ? fields.text.trim() : ''
  const imageId = typeof fields.imageId === 'string' ? fields.imageId.trim() : ''
  if (Boolean(text) === Boolean(imageId)) {
    // 二选一：两个都给或都不给都不收，避免判定口径含糊。
    throw new ProblemError(400, 'REVIEW_ANSWER_REQUIRED', '文字作答与作答照片只能二选一')
  }
  return text ? { text } : { imageId }
}

function clampLimit(raw: string | undefined): number {
  const parsed = Number(raw ?? HISTORY_DEFAULT_LIMIT)
  if (!Number.isFinite(parsed) || parsed < 1) return HISTORY_DEFAULT_LIMIT
  return Math.min(Math.floor(parsed), 50)
}

function hashOf(value: string): string {
  // 幂等比对只需要稳定指纹：请求体很小，直接用值本身做键更易排障。
  return Buffer.from(value).toString('base64url')
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: string }).code === 'P2002'
}
