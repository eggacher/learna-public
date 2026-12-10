/**
 * 拍题错因推断的后台任务。
 *
 * 与判图任务同一形态：按题领取、失败退避、进程重启后靠 claimedAt 超时重领。
 * 三条硬约束：
 * - 批改错因优先：写入前确认这道题仍没有 errorReason，已有批改错因就把任务收成 SKIPPED；
 * - 只改推断自己的两栏，不递增版本、不发事件、不碰索引——推断内容不进检索与统计口径；
 * - 模型看不清时写入空结果并落 READY，详情页走降级文案，不重试也不硬凑。
 */
import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common'
import { newId } from '@server/http'
import { logger } from '@server/log'
import { runWithObservation } from '@server/llm'
import { LlmObservationService } from '../observability/llm-observation.service'
import { PrismaService } from '../prisma/prisma.module'
import { ERROR_INFERRER, type ErrorInferencePort, type ErrorInferenceResult } from './error-inference.port'
import { QuestionImageService } from './question-image.service'

const CLAIM_TIMEOUT_MS = 180_000
const POLL_INTERVAL_MS = 5_000
const BATCH_SIZE = 3
/** 失败退避：1、5、30、120 分钟；超过次数落 FAILED，等人工重跑或换模型。 */
const RETRY_DELAYS_MS = [60_000, 300_000, 1_800_000, 7_200_000]
const MAX_ATTEMPTS = RETRY_DELAYS_MS.length + 1
/** 详情页一栏放不下更长的文本；超长生成在适配器里已算不合法，这里再兜一次。 */
const MAX_REASON_CHARS = 120

@Injectable()
export class ErrorInferenceWorker implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | null = null
  private running = false

  constructor(
    private readonly prisma: PrismaService,
    private readonly images: QuestionImageService,
    private readonly observation: LlmObservationService,
    @Inject(ERROR_INFERRER) private readonly inferrer: ErrorInferencePort,
  ) {}

  onModuleInit(): void {
    if (process.env.MISTAKE_WORKER_DISABLED === '1') {
      return
    }
    // 假实现无法真实推断，不应消耗历史任务，也不该把任务推成终态。
    if (this.inferrer.identity === 'fake') {
      return
    }
    this.timer = setInterval(() => {
      void this.pollOnce().catch((error: unknown) => logger.warn('[mistake] error inference poll failed', error))
    }, POLL_INTERVAL_MS)
    this.timer.unref?.()
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer)
    }
    this.timer = null
  }

  async pollOnce(): Promise<void> {
    if (this.running) {
      return
    }
    this.running = true
    try {
      const now = new Date()
      const stale = new Date(now.getTime() - CLAIM_TIMEOUT_MS)
      const jobs = await this.prisma.mistakeInferenceJob.findMany({
        where: {
          status: 'PENDING',
          AND: [
            { OR: [{ nextAt: null }, { nextAt: { lte: now } }] },
            { OR: [{ claimedAt: null }, { claimedAt: { lt: stale } }] },
          ],
        },
        orderBy: [{ nextAt: 'asc' }, { createdAt: 'asc' }],
        select: { mistakeId: true },
        take: BATCH_SIZE,
      })
      for (const job of jobs) {
        await this.process(job.mistakeId)
      }
    } finally {
      this.running = false
    }
  }

  /** 处理一道题的推断：领取 → 取图 → 调用 → 条件写回。运维与测试都直接调它。 */
  async process(mistakeId: string): Promise<void> {
    const owner = newId()
    const claimed = await this.prisma.mistakeInferenceJob.updateMany({
      where: {
        mistakeId,
        status: 'PENDING',
        OR: [
          { claimedAt: null },
          { claimedAt: { lt: new Date(Date.now() - CLAIM_TIMEOUT_MS) } },
        ],
      },
      data: { status: 'PROCESSING', claimedAt: new Date(), claimOwner: owner, attempts: { increment: 1 } },
    })
    if (claimed.count === 0) {
      return
    }
    const job = await this.prisma.mistakeInferenceJob.findUnique({ where: { mistakeId } })
    if (!job) {
      return
    }

    const entry = await this.prisma.mistakeEntry.findFirst({
      where: { id: mistakeId, childId: job.childId },
      select: {
        id: true,
        childId: true,
        question: true,
        studentAnswer: true,
        errorReason: true,
        imageStorageKey: true,
        status: true,
      },
    })
    if (!entry) {
      await this.finish(mistakeId, owner, 'SKIPPED', 'MISTAKE_INFERENCE_ENTRY_MISSING')
      return
    }
    // 批改错因优先：有了批改判定就不再推断，也不覆盖；没有作答或原图同样无从推断。
    if (
      entry.status !== 'ACTIVE' ||
      entry.errorReason !== null ||
      !entry.imageStorageKey ||
      entry.studentAnswer.trim() === ''
    ) {
      await this.finish(mistakeId, owner, 'SKIPPED', 'MISTAKE_INFERENCE_NOT_APPLICABLE')
      return
    }

    let result: ErrorInferenceResult
    try {
      const image = await this.images.readForModel(entry.childId, mistakeId, entry.imageStorageKey)
      result = await runWithObservation(
        { sink: this.observation, traceId: `mistake-inference:${mistakeId}` },
        () =>
          this.inferrer.infer({
            image: image.content,
            contentType: image.contentType,
            question: entry.question,
            studentAnswer: entry.studentAnswer,
          }),
      )
    } catch (error) {
      const errorCode = errorCodeOf(error)
      logger.warn('[mistake] error inference failed', mistakeId, errorCode)
      await this.defer(mistakeId, owner, errorCode)
      return
    }

    await this.applyResult(entry.childId, mistakeId, owner, entry.question, entry.imageStorageKey, result)
  }

  /**
   * 写回推断结果。
   * 条件更新兜住并发：模型看图期间题面或图片变了、或批改侧刚补上了错因，都不能用旧结论覆盖。
   */
  private async applyResult(
    childId: string,
    mistakeId: string,
    owner: string,
    expectedQuestion: string,
    expectedImageKey: string,
    result: ErrorInferenceResult,
  ): Promise<void> {
    const errorReason = result.errorReason?.trim().slice(0, MAX_REASON_CHARS) ?? null
    await this.prisma.$transaction(async (transaction) => {
      const stillOwner = await transaction.mistakeInferenceJob.updateMany({
        where: { mistakeId, childId, status: 'PROCESSING', claimOwner: owner },
        data: {
          status: 'READY',
          claimedAt: null,
          claimOwner: null,
          nextAt: null,
          errorCode: errorReason ? null : 'MISTAKE_INFERENCE_UNCERTAIN',
        },
      })
      if (stillOwner.count !== 1) {
        // 领取已失效（人工清除或另一进程接手）：放弃这次结果，不写业务字段。
        return
      }
      const written = await transaction.mistakeEntry.updateMany({
        where: {
          id: mistakeId,
          childId,
          errorReason: null,
          question: expectedQuestion,
          imageStorageKey: expectedImageKey,
        },
        data: {
          inferredErrorReason: errorReason,
          inferredErrorType: errorReason ? result.errorType : null,
          inferredErrorStatus: 'READY',
        },
      })
      if (written.count !== 1) {
        // 期间批改侧补上了错因或题面变了：推断作废，任务收成 SKIPPED 不再重试。
        await transaction.mistakeInferenceJob.updateMany({
          where: { mistakeId, childId },
          data: { status: 'SKIPPED', errorCode: 'MISTAKE_INFERENCE_SOURCE_CHANGED', claimedAt: null, claimOwner: null },
        })
      }
    })
  }

  private async finish(
    mistakeId: string,
    owner: string,
    status: 'SKIPPED' | 'FAILED',
    errorCode: string,
  ): Promise<void> {
    await this.prisma.mistakeInferenceJob.updateMany({
      where: { mistakeId, status: 'PROCESSING', claimOwner: owner },
      data: { status, errorCode, claimedAt: null, claimOwner: null, nextAt: null },
    })
  }

  /** 失败退避：前几次很快重试，后面拉长；超过上限落 FAILED，避免供应商故障时一直烧钱。 */
  private async defer(mistakeId: string, owner: string, errorCode: string): Promise<void> {
    const job = await this.prisma.mistakeInferenceJob.findUnique({
      where: { mistakeId },
      select: { attempts: true },
    })
    const attempts = job?.attempts ?? MAX_ATTEMPTS
    if (attempts >= MAX_ATTEMPTS) {
      await this.prisma.mistakeInferenceJob.updateMany({
        where: { mistakeId, status: 'PROCESSING', claimOwner: owner },
        data: { status: 'FAILED', errorCode, claimedAt: null, claimOwner: null },
      })
      return
    }
    const delay = retryDelayMsOf(attempts)
    await this.prisma.mistakeInferenceJob.updateMany({
      where: { mistakeId, status: 'PROCESSING', claimOwner: owner },
      data: {
        status: 'PENDING',
        errorCode,
        nextAt: new Date(Date.now() + delay),
        claimedAt: null,
        claimOwner: null,
      },
    })
  }
}

/** 第 attempts 次失败后等多久重试；次数超上限由调用方落 FAILED。 */
export function retryDelayMsOf(attempts: number): number {
  const index = Math.min(Math.max(attempts, 1) - 1, RETRY_DELAYS_MS.length - 1)
  return RETRY_DELAYS_MS[index] ?? RETRY_DELAYS_MS[0]!
}

/** 重试上限：超过即落 FAILED，避免供应商故障时无休止烧钱。 */
export const MAX_INFERENCE_ATTEMPTS = MAX_ATTEMPTS

/** ProblemError 带的是对外码（如题图不可用）；其余按推断不可用记，便于排查时区分来源。 */
function errorCodeOf(error: unknown): string {
  if (error instanceof Error && error.message.startsWith('MISTAKE_')) {
    return error.message.slice(0, 64)
  }
  return 'MISTAKE_ERROR_INFERENCE_UNAVAILABLE'
}
