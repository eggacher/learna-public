/** 错题题图异步判图：未知保持未知，更新指纹并使旧索引失效。 */
import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common'
import { newId } from '@server/http'
import { logger } from '@server/log'
import { runWithObservation } from '@server/llm'
import { LlmObservationService } from '../observability/llm-observation.service'
import { PrismaService } from '../prisma/prisma.module'
import { IndexWorker } from '../search/index-worker.service'
import { SemanticIndexService } from '../search/index.service'
import { DIAGRAM_DETECTOR, type DiagramDetectionPort } from './diagram-detection.port'
import { fingerprintOf } from './fingerprint'
import { QuestionImageService } from './question-image.service'

const CLAIM_TIMEOUT_MS = 120_000
const POLL_INTERVAL_MS = 5_000
const RETRY_DELAY_MS = 3_600_000

@Injectable()
export class DiagramWorker implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | null = null
  private running = false

  constructor(
    private readonly prisma: PrismaService,
    private readonly indexWorker: IndexWorker,
    private readonly index: SemanticIndexService,
    private readonly observation: LlmObservationService,
    private readonly images: QuestionImageService,
    @Inject(DIAGRAM_DETECTOR) private readonly detector: DiagramDetectionPort,
  ) {}

  onModuleInit(): void {
    if (process.env.MISTAKE_WORKER_DISABLED === '1') {
      return
    }
    // 假实现无法真实判断图片，不应消耗历史任务或推迟将来的真实补判。
    const provider = (process.env.MISTAKE_DIAGRAM_DETECTOR ?? process.env.MISTAKE_CLASSIFIER ?? 'fake').toLowerCase()
    if (provider !== 'llm') {
      return
    }
    this.timer = setInterval(() => {
      void this.pollOnce().catch((error: unknown) => logger.warn('[mistake] diagram poll failed', error))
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
      const entries = await this.prisma.mistakeEntry.findMany({
        where: {
          status: 'ACTIVE',
          diagramAssessmentStatus: 'UNKNOWN',
          imageStorageKey: { not: null },
          AND: [
            { OR: [{ diagramNextAt: null }, { diagramNextAt: { lte: now } }] },
            { OR: [{ diagramClaimedAt: null }, { diagramClaimedAt: { lt: stale } }] },
          ],
        },
        orderBy: { collectedAt: 'asc' },
        select: { id: true },
        take: 3,
      })
      for (const entry of entries) {
        await this.process(entry.id)
      }
    } finally {
      this.running = false
    }
  }

  async process(mistakeId: string): Promise<void> {
    const now = new Date()
    const owner = newId()
    const claimed = await this.prisma.mistakeEntry.updateMany({
      where: {
        id: mistakeId,
        status: 'ACTIVE',
        diagramAssessmentStatus: 'UNKNOWN',
        imageStorageKey: { not: null },
        OR: [{ diagramClaimedAt: null }, { diagramClaimedAt: { lt: new Date(now.getTime() - CLAIM_TIMEOUT_MS) } }],
      },
      data: { diagramClaimedAt: now, diagramClaimOwner: owner, diagramAttempts: { increment: 1 } },
    })
    if (!claimed.count) {
      return
    }
    const entry = await this.prisma.mistakeEntry.findUnique({ where: { id: mistakeId } })
    if (!entry?.imageStorageKey) {
      return
    }
    try {
      const image = await this.images.readForModel(entry.childId, mistakeId, entry.imageStorageKey)
      const hasDiagram = await runWithObservation(
        { sink: this.observation, traceId: `mistake-diagram:${mistakeId}` },
        () => this.detector.detect({ image: image.content, contentType: image.contentType, question: entry.question }),
      )
      if (hasDiagram === null) {
        await this.defer(mistakeId, owner)
        return
      }
      const changed = await this.applyResult(entry.childId, mistakeId, owner, hasDiagram, entry.question, entry.imageStorageKey)
      if (changed) {
        await this.indexWorker.kick(mistakeId, entry.childId)
      }
    } catch (error) {
      logger.warn('[mistake] diagram detection failed', mistakeId, error instanceof Error ? error.message : 'UNKNOWN')
      await this.defer(mistakeId, owner)
    }
  }

  private async defer(mistakeId: string, owner: string): Promise<void> {
    await this.prisma.mistakeEntry.updateMany({
      where: { id: mistakeId, diagramAssessmentStatus: 'UNKNOWN', diagramClaimOwner: owner },
      data: { diagramClaimedAt: null, diagramClaimOwner: null, diagramNextAt: new Date(Date.now() + RETRY_DELAY_MS) },
    })
  }

  private async applyResult(
    childId: string,
    mistakeId: string,
    owner: string,
    hasDiagram: boolean,
    expectedQuestion: string,
    expectedImageKey: string,
  ): Promise<boolean> {
    return this.prisma.$transaction(async (transaction) => {
      // 与收录共用孩子锁，避免补判指纹与新收录并发重复或误合并。
      await transaction.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${childId}))`
      await transaction.$queryRaw`SELECT "id" FROM mistake."MistakeEntry" WHERE "id" = ${mistakeId} FOR UPDATE`
      const entry = await transaction.mistakeEntry.findFirst({
        where: { id: mistakeId, childId, status: 'ACTIVE', diagramAssessmentStatus: 'UNKNOWN', diagramClaimOwner: owner },
      })
      if (!entry) {
        return false
      }
      // 模型看图期间题面或照片可能变化，旧结论不得覆盖新内容。
      if (entry.question !== expectedQuestion || entry.imageStorageKey !== expectedImageKey) {
        throw new Error('MISTAKE_DIAGRAM_SOURCE_CHANGED')
      }
      const fingerprint = fingerprintOf(entry.question, hasDiagram)
      const collision = await transaction.mistakeEntry.findFirst({
        where: { childId, fingerprint, status: 'ACTIVE', id: { not: mistakeId } },
        select: { id: true },
      })
      if (collision) {
        // 指纹冲突说明库里已有「同文无图」的合并题；有图结论不能覆盖它，交给用户裁决或人工处理。
        throw new Error('MISTAKE_DIAGRAM_FINGERPRINT_CONFLICT')
      }
      const changed = entry.hasDiagram !== hasDiagram
      await transaction.mistakeEntry.update({
        where: { id: mistakeId },
        data: {
          hasDiagram,
          fingerprint,
          diagramAssessmentStatus: 'CONFIRMED',
          diagramClaimedAt: null,
          diagramClaimOwner: null,
          diagramNextAt: null,
        },
      })
      if (changed) {
        await transaction.mistakeChunk.updateMany({ where: { mistakeId, childId, isActive: true }, data: { isActive: false } })
        await transaction.mistakeIndexJob.updateMany({
          where: { mistakeId, childId },
          data: { status: 'FAILED', errorCode: 'MISTAKE_DIAGRAM_CHANGED', claimedAt: null, claimOwner: null },
        })
        if (entry.knowledgePointId) {
          // 新索引任务与标记同事务提交，进程崩溃后轮询也能继续重建。
          const { strategyVersion, model, dim } = this.index.identity
          await transaction.mistakeIndexJob.upsert({
            where: { mistakeId_strategyVersion_model: { mistakeId, strategyVersion, model } },
            create: { id: newId(), mistakeId, childId, strategyVersion, model, dim, status: 'PENDING' },
            update: { status: 'PENDING', errorCode: null, claimedAt: null, claimOwner: null, chunkCount: 0 },
          })
        }
      }
      return changed
    })
  }
}
