/**
 * 语义索引 worker：把「收录」与「向量化」解耦。
 *
 * embedding 慢且可能失败，因此不放在收录请求里：收录只登记任务，worker 异步处理。
 * 恢复语义与收录 worker 一致：claimedAt 超时即认为持有者已崩溃，可被重新领取。
 */
import { Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common'
import { logger } from '@server/log'
import { newId } from '@server/http'
import { PrismaService } from '../prisma/prisma.module'
import { SemanticIndexService } from './index.service'

/** 领取超时：embedding 批量调用可能到分钟级，这里给足余量。 */
const STALE_CLAIM_MS = 120_000
const POLL_INTERVAL_MS = 3_000
/** 单次轮询最多处理几个任务，避免一次吃满 embedding 配额。 */
const BATCH = 5

@Injectable()
export class IndexWorker implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | null = null
  /** 进程内去重：同一任务不被同一进程并发处理两次。 */
  private readonly running = new Set<string>()

  constructor(
    private readonly prisma: PrismaService,
    private readonly index: SemanticIndexService,
  ) {}

  onModuleInit(): void {
    // 测试环境不自动轮询：用例会显式调用 pollOnce/process，避免与断言抢数据。
    if (process.env.MISTAKE_WORKER_DISABLED === '1') return
    this.timer = setInterval(() => {
      void this.pollOnce()
    }, POLL_INTERVAL_MS)
    this.timer.unref?.()
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  /** 收录后调用：登记任务并立即尝试一次；失败不影响收录结果，轮询会兜住。 */
  async kick(mistakeId: string, childId: string): Promise<void> {
    try {
      await this.index.enqueue(mistakeId, childId)
      const job = await this.prisma.mistakeIndexJob.findFirst({
        where: { mistakeId, status: 'PENDING' },
        orderBy: { createdAt: 'desc' },
        select: { id: true },
      })
      if (job) await this.process(job.id)
    } catch (error) {
      logger.warn('[mistake] index kick failed', mistakeId, error)
    }
  }

  /** 扫一批到期任务（重启恢复与漏触发兜底）。 */
  async pollOnce(): Promise<void> {
    const staleBefore = new Date(Date.now() - STALE_CLAIM_MS)
    const due = await this.prisma.mistakeIndexJob.findMany({
      where: {
        OR: [
          { status: 'PENDING' },
          { status: 'PROCESSING', claimedAt: { lt: staleBefore } },
          { status: 'PROCESSING', claimedAt: null },
        ],
      },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
      take: BATCH,
    })

    for (const job of due) {
      if (this.running.has(job.id)) continue
      await this.process(job.id)
    }
  }

  /** 领取并处理：更新影响行数为 0 说明被别人抢走，直接跳过。 */
  async process(jobId: string): Promise<void> {
    if (this.running.has(jobId)) return
    this.running.add(jobId)
    const owner = newId()
    try {
      const staleBefore = new Date(Date.now() - STALE_CLAIM_MS)
      const claimed = await this.prisma.mistakeIndexJob.updateMany({
        where: {
          id: jobId,
          OR: [
            { status: 'PENDING' },
            { status: 'PROCESSING', claimedAt: { lt: staleBefore } },
            { status: 'PROCESSING', claimedAt: null },
          ],
        },
        data: {
          status: 'PROCESSING',
          claimedAt: new Date(),
          claimOwner: owner,
          attempts: { increment: 1 },
        },
      })
      if (claimed.count === 0) return
      await this.index.process(jobId, owner)
    } catch (error) {
      // 未预期异常兜底：任务标记失败，等重建或重试，不无限重排
      // 内容变化时任务可能已重新排队；旧工作不能覆盖新的 PENDING。
      await this.prisma.mistakeIndexJob
        .updateMany({ where: { id: jobId, status: 'PROCESSING', claimOwner: owner }, data: { status: 'FAILED', errorCode: 'MISTAKE_INTERNAL_ERROR' } })
        .catch(() => {})
      logger.warn('[mistake] index job failed', jobId, error)
    } finally {
      this.running.delete(jobId)
    }
  }
}
