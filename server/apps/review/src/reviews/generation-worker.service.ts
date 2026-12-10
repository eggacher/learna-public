/**
 * 出题 worker：领取 GENERATING 的作答，生成题目；失败留错误码并退避，重启可继续。
 * 领取纪律与错题分类 worker 同构（领取超时 120s、一次 3 条、attempts 上限 3 次）。
 */
import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common'
import { runWithObservation } from '@server/llm'
import { LlmObservationService } from '../observability/llm-observation.service'
import { PrismaService } from '../prisma/prisma.module'
import { AccountProfileClient } from './account-profile.client'
import { GENERATOR, type GenerationPort } from './generation.port'
import { buildGenerationInput } from './generation-input'
import { MistakeSnapshotClient } from './mistake.client'
import { verifyDiagramQuestion } from './diagram-template'
import { toPrismaDiagram } from './diagram-storage'

const POLL_INTERVAL_MS = 5_000
const CLAIM_STALE_MS = 120_000
const BATCH_SIZE = 3
const MAX_GEN_ATTEMPTS = 3
/** 退避阶梯：模型抖动一次等 1 分钟，二次 5 分钟，三次判失败（可被人工重触发）。 */
const BACKOFF_MS = [60_000, 300_000, 900_000]

@Injectable()
export class GenerationWorker implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | null = null
  private running = false

  constructor(
    private readonly prisma: PrismaService,
    private readonly snapshots: MistakeSnapshotClient,
    private readonly profiles: AccountProfileClient,
    @Inject(GENERATOR) private readonly generator: GenerationPort,
    // 单测不注入时观测旁路原样跳过
    private readonly observation?: LlmObservationService,
  ) {}

  onModuleInit(): void {
    if (process.env.REVIEW_WORKER_DISABLED === '1') {
      return
    }
    this.timer = setInterval(() => {
      void this.pollOnce()
    }, POLL_INTERVAL_MS)
    this.timer.unref?.()
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer)
    }
  }

  /** 创建作答后立刻推一把，不必等下一个轮询周期。 */
  async kick(attemptId: string): Promise<void> {
    if (process.env.REVIEW_WORKER_DISABLED === '1') return
    void this.process(attemptId).catch(() => {
      // 主动推失败不算错误：轮询会再领，错误码已落库。
    })
  }

  async pollOnce(): Promise<void> {
    if (this.running) return
    this.running = true
    try {
      const now = new Date()
      const stale = new Date(now.getTime() - CLAIM_STALE_MS)
      const rows = await this.prisma.reviewAttempt.findMany({
        where: {
          status: 'GENERATING',
          AND: [
            { OR: [{ genNextAt: null }, { genNextAt: { lte: now } }] },
            { OR: [{ genClaimedAt: null }, { genClaimedAt: { lt: stale } }] },
          ],
        },
        select: { id: true },
        orderBy: { createdAt: 'asc' },
        take: BATCH_SIZE,
      })
      for (const row of rows) {
        await this.process(row.id)
      }
    } finally {
      this.running = false
    }
  }

  async process(attemptId: string): Promise<void> {
    const now = new Date()
    const claimed = await this.prisma.reviewAttempt.updateMany({
      where: {
        id: attemptId,
        status: 'GENERATING',
        OR: [{ genClaimedAt: null }, { genClaimedAt: { lt: new Date(now.getTime() - CLAIM_STALE_MS) } }],
      },
      data: {
        genClaimedAt: now,
        genClaimOwner: `${process.pid}-${now.getTime()}-${Math.random().toString(36).slice(2)}`,
        genAttempts: { increment: 1 },
      },
    })
    if (!claimed.count) return

    const attempt = await this.prisma.reviewAttempt.findUnique({
      where: { id: attemptId },
      include: { schedule: true },
    })
    if (!attempt) return

    try {
      const input = await buildGenerationInput(attempt, this.snapshots, this.profiles)
      // S19 P0：出题调用挂观测上下文（用复习任务 id 关联）
      const generated = await runWithObservation(
        { sink: this.observation ?? { save: async () => undefined }, traceId: `review-generate:${attemptId}` },
        async () => {
          try {
            const result = await this.generator.generate(input)
            if (input.sourceImage) {
              // 端口实现也不可信：写库前统一校验题干、图与答案，替身同样不能绕过。
              const verified = result.diagram ? verifyDiagramQuestion(result.diagram, result.standardAnswer) : null
              if (!verified || verified.question !== result.question) {
                throw new Error('REVIEW_DIAGRAM_UNSUPPORTED')
              }
            }
            return result
          } catch (error) {
            // 已拍板：今日复习的 C 档暂维持原有纯文字出题，独立练习不能兜底。
            if (input.sourceImage && attempt.scheduleId && errorCodeOf(error) === 'REVIEW_DIAGRAM_UNSUPPORTED') {
              const { sourceImage: _sourceImage, ...textInput } = input
              return this.generator.generate(textInput)
            }
            throw error
          }
        },
      )
      if (input.sourceImage && !attempt.scheduleId && !generated.diagram) {
        throw new Error('REVIEW_DIAGRAM_UNSUPPORTED')
      }
      await this.prisma.reviewAttempt.updateMany({
        where: { id: attemptId, status: 'GENERATING' },
        data: {
          status: 'READY',
          question: generated.question,
          questionDiagram: toPrismaDiagram(generated.diagram),
          standardAnswer: generated.standardAnswer,
          judgeable: generated.judgeable,
          hint: generated.hint,
          explanation: generated.explanation,
          // 不写 mainKnowledgePoint：建作答时存的是知识点对象，生成器回传的只是 path，
          // 覆盖会把契约里的对象压成字符串（前端拿不到 label/subject）。
          generationModel: generated.diagram
            ? process.env.VISION_MODEL ?? 'unknown'
            : process.env.REVIEW_MODEL ?? process.env.VISION_MODEL ?? 'unknown',
          errorCode: null,
          genNextAt: null,
          genClaimedAt: null,
          genClaimOwner: null,
        },
      })
    } catch (error) {
      await this.recordFailure(attemptId, attempt.genAttempts, errorCodeOf(error))
    }
  }

  /** 失败不丢题：留错误码与下次时间；到上限才标 GENERATION_FAILED（可人工重触发）。 */
  private async recordFailure(attemptId: string, attemptsUsed: number, errorCode: string): Promise<void> {
    const terminal = errorCode === 'REVIEW_DIAGRAM_PENDING' || errorCode === 'REVIEW_DIAGRAM_UNSUPPORTED'
    const exhausted = terminal || attemptsUsed >= MAX_GEN_ATTEMPTS
    const nextAt = terminal ? null : nextGenAtFor(attemptsUsed)
    await this.prisma.reviewAttempt.updateMany({
      where: { id: attemptId, status: 'GENERATING' },
      data: {
        status: exhausted ? 'GENERATION_FAILED' : 'GENERATING',
        errorCode: terminal ? errorCode : exhausted ? 'REVIEW_QUESTION_GENERATION_FAILED' : errorCode,
        genNextAt: nextAt,
        genClaimedAt: null,
        genClaimOwner: null,
      },
    })
  }

}

/**
 * 退避阶梯：第 1、2 次失败各等 1、5 分钟再试，第 3 次转 GENERATION_FAILED。
 * 单独抽成纯函数便于测试——线上「失败即丢题」是最难排查的一类问题。
 */
export function nextGenAtFor(attemptsUsed: number, now = Date.now()): Date | null {
  if (attemptsUsed >= MAX_GEN_ATTEMPTS) return null
  const index = Math.min(Math.max(attemptsUsed, 1) - 1, BACKOFF_MS.length - 1)
  return new Date(now + BACKOFF_MS[index])
}

/** 只透传固定错误码，避免把供应商错误文本写进库。 */
export function errorCodeOf(error: unknown): string {
  const message = error instanceof Error ? error.message : ''
  if (message.startsWith('REVIEW_')) return message
  return 'REVIEW_MODEL_UNAVAILABLE'
}
