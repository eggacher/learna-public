/**
 * 处理进程：轮询领取「处理中」的报告并交给流水线。
 *
 * 为什么用「领取 + 超时」而不是内存队列：进程重启后内存队列全丢，
 * 报告会永远停在处理中。领取权写在库里，超时即可被任何进程重新领取，
 * 因此单进程崩溃或发布重启都不会卡单（多副本也只是抢同一条领取权）。
 */
import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common'
import { logger } from '@server/log'
import { randomUUID } from 'node:crypto'
import { hostname } from 'node:os'
import { EVENT_BUS, EventBus } from '@server/bus'
import { newId } from '@server/http'
import { PrismaService } from '../prisma/prisma.module'
import type { PipelineOptions } from './config'
import { photoGradedEvent } from './pipeline-events'
import { PIPELINE_OPTIONS } from './pipeline.tokens'
import { GradingPipelineService, type PublishInput } from './pipeline.service'
import { withClaimHeartbeat } from './claim-heartbeat'

export interface Claim {
  reportId: string
  childId: string
  owner: string
  attemptNo: number
}

@Injectable()
export class ReportWorker implements OnModuleInit, OnModuleDestroy {
  private readonly owner = `${hostname()}:${process.pid}:${newId().slice(0, 6)}`
  private running = false
  /** 并发循环：一条卡住时其他循环仍能推进队列。 */
  private readonly loops: Promise<void>[] = []
  private readonly enabled: boolean

  constructor(
    private readonly prisma: PrismaService,
    private readonly pipeline: GradingPipelineService,
    // 接口在运行期没有元数据，必须显式给注入令牌，否则 Nest 解析成 Object 启动失败。
    @Inject(PIPELINE_OPTIONS) private readonly options: PipelineOptions,
    @Inject(EVENT_BUS) private readonly bus: EventBus,
  ) {
    // 默认开启；集成测试与「只跑接口」的场景用环境变量关掉，避免抢走测试数据。
    this.enabled = process.env.GRADING_WORKER_ENABLED !== 'false'
  }

  onModuleInit(): void {
    if (!this.enabled) {
      logger.info('[grading] 处理进程已关闭（GRADING_WORKER_ENABLED=false）')
      return
    }
    this.running = true
    for (let index = 0; index < this.options.concurrency; index += 1) {
      this.loops.push(this.runLoop())
    }
  }

  async onModuleDestroy(): Promise<void> {
    this.running = false
    await Promise.all(this.loops)
  }

  /** 领取一条待处理报告；拿不到返回 null。 */
  async claimNext(now = new Date()): Promise<Claim | null> {
    const staleBefore = new Date(now.getTime() - this.options.claimTtlMs)
    const candidates = await this.prisma.gradingReport.findMany({
      where: {
        status: 'PROCESSING',
        OR: [{ claimedAt: null }, { claimedAt: { lt: staleBefore } }],
      },
      orderBy: { createdAt: 'asc' },
      take: 5,
      select: { id: true, childId: true, attemptCount: true, queuedAt: true, claimedAt: true },
    })

    for (const candidate of candidates) {
      // 条件更新即抢占：只有把 claimedAt 从「空或过期」改成功的那一方才算领到。
      const taken = await this.prisma.gradingReport.updateMany({
        where: {
          id: candidate.id,
          status: 'PROCESSING',
          queuedAt: candidate.queuedAt,
          OR: [{ claimedAt: null }, { claimedAt: { lt: staleBefore } }],
        },
        data: {
          claimedAt: now,
          claimOwner: this.owner,
          attemptCount: { increment: 1 },
        },
      })
      if (taken.count === 0) continue

      const attemptNo = candidate.attemptCount + 1
      // 租约过期后接管不等于重新入队；旧数据或时钟倒退也不能推算正常排队时间。
      const elapsedMs = candidate.claimedAt === null && candidate.queuedAt !== null && now >= candidate.queuedAt
        ? now.getTime() - candidate.queuedAt.getTime()
        : null
      logger.info('[grading-timing]', JSON.stringify({
        reportId: candidate.id, attemptNo, stage: 'queue',
        outcome: elapsedMs === null ? 'unknown' : 'completed', elapsedMs,
        clock: 'wall',
      }))
      await this.prisma.gradingAttempt.create({
        data: {
          id: newId(),
          reportId: candidate.id,
          childId: candidate.childId,
          attemptNo,
          stage: 'PREPROCESS',
          status: 'RUNNING',
          provider: process.env.GRADING_PROVIDER ?? 'fake',
        },
      })
      return { reportId: candidate.id, childId: candidate.childId, owner: this.owner, attemptNo }
    }
    return null
  }

  /** 跑一批（测试与手动触发用）：连续领取直到队列空。 */
  async drain(limit = 50): Promise<number> {
    let processed = 0
    while (processed < limit) {
      const claim = await this.claimNext()
      if (!claim) break
      await this.processClaim(claim)
      processed += 1
    }
    return processed
  }

  /** 长任务运行期间续期；停止后由领取超时机制接管。 */
  private async processClaim(claim: Claim): Promise<void> {
    await withClaimHeartbeat(this.prisma, claim, this.options.claimTtlMs, () =>
      this.pipeline.process(claim, { publish: (input) => this.publish(input) }))
  }

  /** 报告完成事件：事务提交后再发，下游才查得到已写入的题框。 */
  private async publish(input: PublishInput): Promise<void> {
    await this.bus.publish(
      photoGradedEvent({
        reportId: input.reportId,
        childId: input.childId,
        subject: input.subject,
        taskId: input.taskId,
        traceId: randomUUID(),
        frames: input.frames.map((frame, index) => ({
          frameId: frame.graded.result.frameId,
          revision: 1,
          result: frame.graded.result.result,
          question: frame.graded.result.question,
          studentAnswer: frame.graded.result.studentAnswer,
          explanation: frame.graded.result.explanation,
          errorReason: frame.graded.result.errorReason,
          knowledgePointName: frame.graded.result.knowledgePointName,
        })),
      }),
    )
  }

  private async runLoop(): Promise<void> {
    while (this.running) {
      let worked = false
      try {
        const claim = await this.claimNext()
        if (claim) {
          worked = true
          await this.processClaim(claim)
        }
      } catch (error) {
        // 单条报告出问题不能带走整个进程：记日志后继续下一条。
        logger.error('[grading] 处理循环异常', error)
      }
      if (!worked) {
        await new Promise((resolve) => setTimeout(resolve, this.options.pollIntervalMs))
      }
    }
  }
}
