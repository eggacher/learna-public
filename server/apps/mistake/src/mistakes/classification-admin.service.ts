/**
 * 分类运维：把「认不出」的题放回待分类队列。
 *
 * 认不出被判为终态（不再每小时重试），所以知识骨架扩充、换成更强的模型、
 * 或修好 prompt 之后，需要一次显式的重跑入口，否则老题永远停在认不出。
 */
import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common'
import { logger } from '@server/log'
import { EVENT_TYPES } from '@learna/contracts'
import { EVENT_BUS, EventBus, makeEnvelope } from '@server/bus'
import { newId, ProblemError } from '@server/http'
import { PrismaService } from '../prisma/prisma.module'
import { TERMINAL_CLASSIFICATION_REASONS } from './classification.port'
import { ClassificationWorker } from './classification-worker.service'

@Injectable()
export class ClassificationAdminService implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | null = null
  private publishing = false

  constructor(
    private readonly prisma: PrismaService,
    @Inject(EVENT_BUS) private readonly bus: EventBus,
    private readonly classificationWorker: ClassificationWorker,
  ) {}

  onModuleInit(): void {
    if (process.env.MISTAKE_WORKER_DISABLED === '1') {
      return
    }
    this.timer = setInterval(() => {
      void this.publishPending().catch((error: unknown) => logger.warn('[mistake] correction delivery failed', error))
    }, 5000)
    this.timer.unref?.()
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer)
    }
  }

  /** 只撤销明确指出的旧分类，防止重复请求覆盖后来确认的新分类。 */
  async clearClassification(input: { childId: string; mistakeId: string; expectedKnowledgePointId: string; reason: string }): Promise<{ correctionId: string }> {
    const correctionId = newId()
    await this.prisma.$transaction(async (tx) => {
      // 与索引生成串行化，防止撤销后旧索引又被标为有效。
      await tx.$queryRaw`SELECT "id" FROM mistake."MistakeEntry" WHERE "id" = ${input.mistakeId} FOR UPDATE`
      const entry = await tx.mistakeEntry.findFirst({ where: { id: input.mistakeId, childId: input.childId } })
      if (!entry) {
        throw new ProblemError(404, 'MISTAKE_NOT_FOUND', '错题不存在')
      }
      if (entry.status !== 'ACTIVE' || entry.knowledgePointId !== input.expectedKnowledgePointId) {
        throw new ProblemError(409, 'MISTAKE_CLASSIFICATION_CONFLICT', '知识点已变化，请重新核对')
      }
      const version = entry.version + 1
      await tx.mistakeEntry.update({ where: { id: entry.id }, data: {
        knowledgePointId: null, classificationStatus: 'UNCLASSIFIED', classificationReason: 'MANUAL_CORRECTION',
        classificationNextAt: null, classificationClaimedAt: null, classificationClaimOwner: null, version,
      } })
      await tx.mistakeChunk.updateMany({ where: { mistakeId: entry.id, childId: input.childId, isActive: true }, data: { isActive: false } })
      await tx.mistakeIndexJob.updateMany({ where: { mistakeId: entry.id, childId: input.childId }, data: {
        status: 'FAILED', errorCode: 'MISTAKE_CLASSIFICATION_PENDING', claimedAt: null, claimOwner: null, chunkCount: 0,
      } })
      await tx.classificationCorrection.create({ data: {
        id: correctionId, childId: input.childId, mistakeId: entry.id,
        previousKnowledgePointId: input.expectedKnowledgePointId, reason: input.reason, version,
      } })
    })
    // 事务内已保存投递记录；临时不可用时后台继续重试，不能把已纠正的题报成失败。
    void this.publishPending().catch((error: unknown) => logger.warn('[mistake] correction delivery failed', error))
    return { correctionId }
  }

  async publishPending(): Promise<void> {
    if (this.publishing) {
      return
    }
    this.publishing = true
    try {
      const rows = await this.prisma.classificationCorrection.findMany({ where: { publishedAt: null }, orderBy: { createdAt: 'asc' }, take: 20 })
      for (const row of rows) {
        const envelope = makeEnvelope({
          eventType: EVENT_TYPES.mistakeClassificationCorrected,
          actor: { type: 'SCHEDULER', id: 'classification-correction' },
          traceId: row.id,
          childId: row.childId,
          payload: { correctionId: row.id, childId: row.childId, mistakeId: row.mistakeId,
            previousKnowledgePointId: row.previousKnowledgePointId, correctedAt: row.createdAt.toISOString(), version: row.version },
        })
        // 固定 eventId 使发布成功但标记失败时的重复投递仍可按 D6 去重。
        envelope.eventId = row.id
        await this.bus.publish(envelope)
        await this.prisma.classificationCorrection.updateMany({ where: { id: row.id, publishedAt: null }, data: { publishedAt: new Date() } })
      }
    } finally {
      this.publishing = false
    }
  }

  async requeue(childId?: string): Promise<{ requeued: number }> {
    const result = await this.prisma.mistakeEntry.updateMany({
      where: {
        status: 'ACTIVE',
        ...(childId ? { childId } : {}),
        OR: [
          // 已经是终态的，直接放回队列
          { classificationStatus: 'UNCLASSIFIED' },
          // 判终态之前留下的历史数据：认不出的结论停在 PENDING 的退避队列里
          {
            classificationStatus: 'PENDING',
            classificationReason: { in: [...TERMINAL_CLASSIFICATION_REASONS] },
          },
          // 额度补充后允许主动重试，无需等待原有退避时间。
          { classificationStatus: 'PENDING', classificationReason: { in: ['CLASSIFIER_QUOTA_EXHAUSTED', 'CLASSIFIER_RATE_LIMITED', 'CLASSIFIER_AUTH_FAILED'] } },
        ],
      },
      data: {
        classificationStatus: 'PENDING',
        // 重跑要从干净的重试计数开始，否则第一批失败就吃满退避上限
        classificationAttempts: 0,
        classificationNextAt: null,
        classificationClaimedAt: null,
        classificationClaimOwner: null,
      },
    })
    if (result.count > 0) {
      this.classificationWorker.resumeProvider()
    }
    return { requeued: result.count }
  }
}
