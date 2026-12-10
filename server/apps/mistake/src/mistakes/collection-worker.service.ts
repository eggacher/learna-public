/**
 * 收录操作的后台处理：领取 → 逐题处理 → 收口状态。
 *
 * 为什么不是「进程内 Promise 就完事」：卡片要求后台操作持久化且可恢复。
 * 这里用「领取超时」表达恢复：进程崩在中途时，超过 STALE_CLAIM_MS 的操作
 * 会被下一次轮询重新领取，逐题状态已终态的不再重算。
 */
import { Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common'
import { logger } from '@server/log'
import { newId } from '@server/http'
import { PrismaService } from '../prisma/prisma.module'
import { MistakeWriter } from './mistake-writer'
import { IndexWorker } from '../search/index-worker.service'

/** 领取超时：超过即认定持有者已崩溃，可被重新领取。 */
const STALE_CLAIM_MS = 60_000
/** 轮询间隔：兜住「提交后发布/启动丢失」的操作。 */
const POLL_INTERVAL_MS = 5_000

@Injectable()
export class CollectionWorker implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | null = null
  private readonly running = new Set<string>()

  constructor(
    private readonly prisma: PrismaService,
    private readonly writer: MistakeWriter,
    private readonly indexWorker: IndexWorker,
  ) {}

  onModuleInit(): void {
    // 测试环境不自动轮询，避免与用例竞争领取决态数据。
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

  /** 创建后立即触发；失败不影响接口返回，轮询会兜住。 */
  async kick(collectionId: string): Promise<void> {
    try {
      await this.process(collectionId)
    } catch (error) {
      logger.warn('[mistake] collection processing failed', collectionId, error)
    }
  }

  /** 扫一批待处理操作（重启恢复与漏触发兜底）。 */
  async pollOnce(): Promise<void> {
    const staleBefore = new Date(Date.now() - STALE_CLAIM_MS)
    const due = await this.prisma.mistakeCollection.findMany({
      where: {
        status: 'PROCESSING',
        OR: [{ claimedAt: null }, { claimedAt: { lt: staleBefore } }],
      },
      select: { id: true },
      take: 10,
    })
    for (const row of due) {
      await this.kick(row.id)
    }
  }

  async process(collectionId: string): Promise<void> {
    // 同进程内同一操作只允许一个处理器，避免轮询与即刻触发重复处理。
    if (this.running.has(collectionId)) return
    this.running.add(collectionId)
    try {
      const claimOwner = `${process.pid}-${newId()}`
      const staleBefore = new Date(Date.now() - STALE_CLAIM_MS)
      const claimed = await this.prisma.mistakeCollection.updateMany({
        where: {
          id: collectionId,
          status: 'PROCESSING',
          OR: [{ claimedAt: null }, { claimedAt: { lt: staleBefore } }],
        },
        data: { claimedAt: new Date(), claimOwner, attemptCount: { increment: 1 } },
      })
      if (claimed.count === 0) return

      const collection = await this.prisma.mistakeCollection.findUnique({
        where: { id: collectionId },
        include: { items: true },
      })
      if (!collection) return

      for (const item of collection.items) {
        // 已终态的项不重算：重试失败项走新操作，旧结论保留。
        if (item.status !== 'PROCESSING') continue
        await this.processItem(collection.childId, item)
      }

      const remaining = await this.prisma.mistakeCollectionItem.count({
        where: { collectionId, status: 'PROCESSING' },
      })
      await this.prisma.mistakeCollection.update({
        where: { id: collectionId },
        data: {
          status: remaining === 0 ? 'COMPLETED' : 'PROCESSING',
          claimedAt: null,
          claimOwner: null,
        },
      })
    } finally {
      this.running.delete(collectionId)
    }
  }

  private async processItem(
    childId: string,
    item: {
      id: string
      sourceType: string
      reportId: string | null
      frameId: string | null
      photoId: string | null
      collectionReason: string
      expectedRevision: number | null
      confirmedQuestion: string | null
      confirmedStudentAnswer: string | null
      confirmedSubject: string | null
      confirmedHasDiagram: boolean | null
    },
  ): Promise<void> {
    let outcome
    try {
      if (item.sourceType === 'GRADING_REPORT' && item.reportId && item.frameId) {
        outcome = await this.writer.writeReportItem(
          childId,
          {
            reportId: item.reportId,
            frameId: item.frameId,
            expectedRevision: item.expectedRevision ?? 1,
            collectionReason: item.collectionReason,
          },
          newId(),
        )
      } else if (item.sourceType === 'DIRECT_PHOTO' && item.photoId && item.confirmedQuestion) {
        outcome = await this.writer.writePhotoItem(
          childId,
          {
            photoId: item.photoId,
            question: item.confirmedQuestion,
            studentAnswer: item.confirmedStudentAnswer,
            subject: item.confirmedSubject,
            hasDiagram: item.confirmedHasDiagram,
          },
          newId(),
        )
      } else {
        outcome = { status: 'FAILED' as const, errorCode: 'MISTAKE_INTERNAL_ERROR' }
      }
    } catch (error) {
      // 单项故障不能拖垮整批：记录失败码，其余项继续。
      logger.warn('[mistake] collection item write failed', item.id, error)
      outcome = {
        status: 'FAILED' as const,
        errorCode: error instanceof Error && error.name === 'ProblemError'
          ? 'MISTAKE_SOURCE_NOT_ELIGIBLE'
          : 'MISTAKE_INTERNAL_ERROR',
      }
    }

    await this.prisma.mistakeCollectionItem.update({
      where: { id: item.id },
      data: {
        // RESTORED 对客户端语义就是「已收录」，不扩契约枚举；恢复本身由 mistake.restored 事件表达。
        status: outcome.status === 'RESTORED' ? 'COLLECTED' : outcome.status,
        mistakeId: outcome.mistakeId ?? null,
        errorCode: outcome.errorCode ?? null,
      },
    })

    // 索引是派生数据：登记失败或向量化失败都不影响已经完成的收录。
    if ((outcome.status === 'COLLECTED' || outcome.status === 'DUPLICATE' || outcome.status === 'RESTORED') && outcome.mistakeId) {
      try {
        await this.indexWorker.kick(outcome.mistakeId, childId)
      } catch (error) {
        logger.warn('[mistake] enqueue index failed', outcome.mistakeId, error)
      }
    }
  }
}
