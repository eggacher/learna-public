/**
 * 判定：本地精确比对优先，判不了才请模型；图片只能走多模态模型。
 * 判定不确定回 UNDETERMINED（不推进也不重置进度），模型不可用则回退到 READY 让用户重试。
 */
import { Inject, Injectable } from '@nestjs/common'
import { EVENT_BUS, EventBus, makeEnvelope } from '@server/bus'
import { ProblemError, newId } from '@server/http'
import { EVENT_TYPES, type KnowledgePointView } from '@learna/contracts'
import { runWithObservation } from '@server/llm'
import { LlmObservationService } from '../observability/llm-observation.service'
import { PrismaService } from '../prisma/prisma.module'
import { STORAGE, type StoragePort } from '../storage/storage.port'
import { JUDGE, type JudgePort, type JudgeVerdict } from './generation.port'
import { normalizeAnswer } from './providers/fake-providers'
import { ScheduleProgressService } from './schedule-progress.service'

@Injectable()
export class JudgingService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(JUDGE) private readonly judge: JudgePort,
    @Inject(STORAGE) private readonly storage: StoragePort,
    @Inject(EVENT_BUS) private readonly bus: EventBus,
    private readonly progress: ScheduleProgressService,
    // 单测不注入时观测旁路原样跳过
    private readonly observation?: LlmObservationService,
  ) {}

  /** 对已抢占（status=JUDGING）的作答做出判定并落库；失败回退到 READY。 */
  async judgeAttempt(attemptId: string): Promise<void> {
    const attempt = await this.prisma.reviewAttempt.findUnique({ where: { id: attemptId } })
    if (!attempt || attempt.status !== 'JUDGING') {
      return
    }

    let verdict: JudgeVerdict
    let judgingMode: 'EXACT' | 'LLM_TEXT' | 'LLM_IMAGE'
    // S19 P0：判定调用挂观测上下文，用复习任务 id 关联；没注入 sink 时旁路原样跳过
    const judgeWith = <T>(action: () => Promise<T>): Promise<T> =>
      runWithObservation(
        { sink: this.observation ?? { save: async () => undefined }, traceId: `review-judge:${attemptId}` },
        action,
      )
    try {
      if (attempt.answerImageId) {
        judgingMode = 'LLM_IMAGE'
        const key = await this.imageKeyOf(attempt.childId, attempt.answerImageId)
        const image = await this.storage.read(key)
        verdict = await judgeWith(() =>
          this.judge.judgeImage({
            question: attempt.question ?? '',
            standardAnswer: attempt.standardAnswer ?? '',
            answerImage: image,
          }),
        )
      } else if (attempt.judgeable && (
        answerMatches(attempt.answerText, attempt.standardAnswer) ||
        answerMatchesDiagram(attempt.answerText, attempt.standardAnswer, attempt.questionDiagram)
      )) {
        // 客观题先精确比对：省一次模型调用，也让「格式差异」不算错。
        judgingMode = 'EXACT'
        verdict = { result: 'CORRECT', reason: null }
      } else {
        judgingMode = 'LLM_TEXT'
        verdict = await judgeWith(() =>
          this.judge.judgeText({
            question: attempt.question ?? '',
            standardAnswer: attempt.standardAnswer ?? '',
            answerText: attempt.answerText ?? '',
          }),
        )
      }
    } catch {
      // 模型不可用不是「答错」：退回 READY + 明确错误码，孩子可以重试判定。
      await this.prisma.reviewAttempt.updateMany({
        where: { id: attemptId, status: 'JUDGING' },
        data: {
          status: 'READY',
          errorCode: 'REVIEW_JUDGE_UNAVAILABLE',
          submissionKey: null,
          submissionHash: null,
          submittedAt: null,
          answerText: null,
          answerImageId: null,
        },
      })
      throw new ProblemError(502, 'REVIEW_JUDGE_UNAVAILABLE', '判定服务暂时不可用，请重试')
    }

    const judgedAt = new Date()
    await this.prisma.reviewAttempt.update({
      where: { id: attemptId },
      data: {
        status: 'JUDGED',
        result: verdict.result,
        judgingMode,
        judgedAt,
        errorCode: verdict.result === 'UNDETERMINED' ? 'REVIEW_ANSWER_UNDETERMINED' : null,
      },
    })

    // 只有有效作答（明确对错 + 提交前没用提示）才推进 SM-2 并置「今日已完成」。
    // 判不了或用过提示：留在今日计划里，孩子还能再交一次（AC-028、AC-062）。
    await this.progress.applyJudgement(attemptId, verdict.result)

    // UNDETERMINED 不进样本：S7 只按明确对错统计（AC-028 的同一纪律）。
    if (verdict.result !== 'UNDETERMINED') {
      await this.bus.publish(
        makeEnvelope({
          eventType: EVENT_TYPES.reviewAttemptCompleted,
          actor: { type: 'SCHEDULER', id: 'review-judge' },
          traceId: newId(),
          childId: attempt.childId,
          payload: {
            attemptId,
            scheduleId: attempt.scheduleId ?? '',
            childId: attempt.childId,
            mistakeId: attempt.mistakeId,
            result: verdict.result,
            hintUsed: attempt.hintUsed,
            knowledgePoint: attempt.knowledgePointInvalidatedAt ? null : (attempt.mainKnowledgePoint as KnowledgePointView | null) ?? null,
            attemptedAt: judgedAt.toISOString(),
            attemptCreatedAt: attempt.createdAt.toISOString(),
          },
        }),
      )
    }
  }

  private async imageKeyOf(childId: string, imageId: string): Promise<string> {
    const image = await this.prisma.reviewImage.findFirst({ where: { id: imageId, childId } })
    if (!image) throw new Error('REVIEW_IMAGE_INVALID')
    return image.storageKey
  }
}

/** 模板题允许携带题目指定的单位；未知单位不能被无条件剥掉。 */
export function answerMatchesDiagram(answerText: string | null, standardAnswer: string | null, diagram: unknown): boolean {
  if (!answerText?.trim() || !standardAnswer?.trim() || !diagram || typeof diagram !== 'object') {
    return false
  }
  const fields = diagram as Record<string, unknown>
  const answer = normalizeAnswer(answerText).replace(/π/g, 'pi')
  const expected = normalizeAnswer(standardAnswer).replace(/π/g, 'pi')
  const suffixes: string[] = []
  if (fields.type === 'CYLINDER_NET') {
    suffixes.push('立方厘米', 'cm3')
  } else if (fields.type === 'RECTANGLE' || fields.type === 'RIGHT_TRIANGLE') {
    if (fields.operation === 'AREA') {
      suffixes.push('平方厘米', 'cm2')
    } else if (fields.operation === 'PERIMETER') {
      suffixes.push('厘米', 'cm')
    }
  } else if (typeof fields.unit === 'string') {
    suffixes.push(normalizeAnswer(fields.unit))
  }
  return answer === expected || suffixes.some((suffix) => answer === `${expected}${suffix}`)
}

/** 精确比对：归一化后才比，空作答不算答对。 */
export function answerMatches(answerText: string | null, standardAnswer: string | null): boolean {
  if (!answerText?.trim() || !standardAnswer?.trim()) return false
  return normalizeAnswer(answerText) === normalizeAnswer(standardAnswer)
}
