/**
 * 分类与收录解耦：领取待分类题，成功后补发收录事件与索引。
 *
 * 「认不出」与「调用失败」要分开收口：模型明确回答「候选里没有合适的」是结论，
 * 每小时重试一次永远好不了，只会白烧额度；调用失败才是可重试的故障。
 */
import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common'
import { logger } from '@server/log'
import {
  CLASSIFIER,
  TERMINAL_CLASSIFICATION_REASONS,
  type ClassificationInput,
  type ClassificationPort,
} from './classification.port'
import { KnowledgePointsService } from './knowledge-points.service'
import { PrismaService } from '../prisma/prisma.module'
import { LlmObservationService } from '../observability/llm-observation.service'
import { IndexWorker } from '../search/index-worker.service'
import { MistakeWriter } from './mistake-writer'
import { newId } from '@server/http'
import { runWithObservation, type LlmCallSink } from '@server/llm'

/** 这些原因是模型的结论而非故障：判终态，等知识骨架扩充或换模型后由重分类接口重跑。 */
const TERMINAL_REASONS = new Set<string>(TERMINAL_CLASSIFICATION_REASONS)

const NOOP_SINK: LlmCallSink = { save: async () => undefined }

@Injectable()
export class ClassificationWorker implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | null = null
  private running = false
  private providerRetryAt = 0
  constructor(
    private readonly prisma: PrismaService,
    private readonly knowledgePoints: KnowledgePointsService,
    private readonly index: IndexWorker,
    private readonly writer: MistakeWriter,
    @Inject(CLASSIFIER) private readonly classifier: ClassificationPort,
    // 单测里不注入也没关系：没有 sink 时观测旁路原样跳过
    private readonly observation?: LlmObservationService,
  ) {}
  onModuleInit(): void {
    if (process.env.MISTAKE_WORKER_DISABLED === '1') {
      return
    }
    this.timer = setInterval(() => {
      void this.pollOnce().catch((error: unknown) => {
        logger.warn('[mistake] classification poll failed', error)
      })
    }, 5000)
    this.timer.unref?.()
  }
  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer)
    }
  }
  /** 运维确认模型恢复并主动重试时，不必等本进程冷却时间耗尽。 */
  resumeProvider(): void {
    this.providerRetryAt = 0
  }
  /**
   * 分类器身份变化时，把「模型没配置/没认出」的旧终态放回队列。
   * MODEL_NULL 只说明「这个模型认不出」，换模型（如 fake 换真模型、模型升级）后值得重试；
   * 其他终态（OUT_OF_CATALOG 等）是骨架层面的结论，仍按设计等人工重分类接口。
   * 身份与落库的 classificationModel 同源：同身份时条件永不命中，每轮空扫零开销、零烧钱。
   */
  async requeueModelNullIfIdentityChanged(): Promise<void> {
    const identity = this.classifier.identity
    const { count } = await this.prisma.mistakeEntry.updateMany({
      where: {
        classificationStatus: 'UNCLASSIFIED',
        classificationReason: 'MODEL_NULL',
        classificationModel: { not: identity },
        status: 'ACTIVE',
        // 暂停来源的题不放：领取条件本来就跳过它们，放了也白占批次
        sources: { some: { eligibility: 'ACTIVE' } },
      },
      data: {
        classificationStatus: 'PENDING',
        // 重跑要从干净的重试计数开始，与 requeue 同口径
        classificationAttempts: 0,
        classificationNextAt: new Date(),
        classificationClaimedAt: null,
        classificationClaimOwner: null,
      },
    })
    if (count > 0) {
      logger.info('[mistake] 分类器身份', identity, '：', count, '道 MODEL_NULL 错题已放回重分类队列')
    }
  }

  async pollOnce(): Promise<void> {
    if (this.running) {
      return
    }
    this.running = true
    try {
      // 额度冷却只影响模型调用，已经完成的分类事件仍必须继续补发。
      await this.publishPendingDeliveries()
      await this.requeueModelNullIfIdentityChanged()
      if (Date.now() < this.providerRetryAt) {
        return
      }
      const now = new Date()
      const stale = new Date(now.getTime() - 120_000)
      const rows = await this.prisma.mistakeEntry.findMany({ where: {
        classificationStatus: 'PENDING', status: 'ACTIVE',
        // 暂停来源不参与领取，避免旧任务占满批次、饿死有效题目。
        sources: { some: { eligibility: 'ACTIVE' } },
        AND: [{ OR: [{ classificationNextAt: null }, { classificationNextAt: { lte: now } }] },
          { OR: [{ classificationClaimedAt: null }, { classificationClaimedAt: { lt: stale } }] }],
      }, select: { id: true }, orderBy: { createdAt: 'asc' }, take: 3 })
      for (const row of rows) {
        if (Date.now() < this.providerRetryAt) {
          break
        }
        await this.process(row.id)
      }
    } finally {
      this.running = false
    }
  }

  /** 事件和分类结果同事务落库，发布失败或进程中断后可重放。 */
  async publishPendingDeliveries(): Promise<void> {
    const deliveries = await this.prisma.classificationDelivery.findMany({
      where: { publishedAt: null }, orderBy: { createdAt: 'asc' }, take: 20,
    })
    for (const delivery of deliveries) {
      const current = await this.prisma.mistakeEntry.findUnique({ where: { id: delivery.mistakeId },
        select: { status: true, knowledgePointId: true } })
      // 过时的分类不能在改判移出或纠正后重新发布为当前结果。
      if (current?.status === 'ACTIVE' && current.knowledgePointId === delivery.knowledgePointId) {
        await this.writer.publishCollectOutcome({ childId: delivery.childId, subject: delivery.subject,
          knowledgePointId: delivery.knowledgePointId, source: { sourceType: delivery.sourceType,
            reportId: delivery.reportId, frameId: delivery.frameId, photoId: delivery.photoId, revision: delivery.revision } },
          delivery.mistakeId, 'COLLECTED', { eventId: delivery.id, version: delivery.version, collectedAt: delivery.collectedAt })
      }
      await this.prisma.classificationDelivery.updateMany({ where: { id: delivery.id, publishedAt: null }, data: { publishedAt: new Date() } })
    }
  }
  async process(id: string): Promise<void> {
    const now = new Date()
    const owner = `${process.pid}-${now.getTime()}-${Math.random()}`
    const claimed = await this.prisma.mistakeEntry.updateMany({ where: {
      id, classificationStatus: 'PENDING', status: 'ACTIVE',
      OR: [{ classificationClaimedAt: null }, { classificationClaimedAt: { lt: new Date(now.getTime() - 120_000) } }],
    }, data: { classificationClaimedAt: now, classificationClaimOwner: owner, classificationAttempts: { increment: 1 } } })
    if (!claimed.count) {
      return
    }
    const entry = await this.prisma.mistakeEntry.findUnique({ where: { id }, include: { sources: true } })
    if (!entry) {
      return
    }
    const source = entry.sources.find((item) => item.eligibility === 'ACTIVE')
    if (!source) {
      // 暂停的来源不能作为收录事件依据；等资格恢复后再分类，避免模型额度白耗。
      await this.prisma.mistakeEntry.updateMany({ where: { id, classificationClaimOwner: owner, classificationStatus: 'PENDING' },
        data: { classificationReason: 'SOURCE_NOT_ACTIVE', classificationNextAt: new Date(Date.now() + 60_000),
          classificationClaimedAt: null, classificationClaimOwner: null } })
      return
    }
    // 批改侧给的候选名只作提示：分类器仍要在骨架树里自己挑，认不出就说认不出。
    // 只取有效来源的提示——申诉中被撤销的来源，它的候选名不可信。
    const candidateHint = entry.sources.find((item) => item.eligibility === 'ACTIVE' && item.knowledgePointHint)
      ?.knowledgePointHint ?? null
    const input: ClassificationInput = {
      question: entry.question,
      subject: entry.subject === 'MATH' || entry.subject === 'CHINESE' || entry.subject === 'ENGLISH'
        ? entry.subject
        : null,
      candidateHint,
    }
    let reason = 'CLASSIFIER_UNAVAILABLE'
    let raw: string | null = null
    let model: string | null = null
    let node: Awaited<ReturnType<KnowledgePointsService['resolve']>> = null
    try {
      // S19 P0：分类调用挂观测上下文，每次模型请求落一条 LlmCall；
      // 关联键用 traceId=mistake:<id>（错题没有 messageId，硬塞会误导 CLI 查询）。
      const diagnosis = await runWithObservation(
        { sink: this.observation ?? NOOP_SINK, traceId: `mistake:${id}` },
        () =>
          this.classifier.classifyDetailed
            ? this.classifier.classifyDetailed(input)
            : this.classifier.classify(input).then((classification) => ({
                classification,
                reason: 'MODEL_NULL',
                response: null,
                model: 'fake',
              })),
      )
      raw = diagnosis.response
      model = diagnosis.model
      reason = diagnosis.reason ?? 'NODE_NOT_FOUND'
      if (reason === 'CLASSIFIER_QUOTA_EXHAUSTED' || reason === 'CLASSIFIER_RATE_LIMITED' || reason === 'CLASSIFIER_AUTH_FAILED') {
        this.providerRetryAt = Date.now() + (reason === 'CLASSIFIER_RATE_LIMITED' ? 60_000 : 3_600_000)
      }
      node = diagnosis.classification ? await this.knowledgePoints.resolve(diagnosis.classification) : null
    } catch {
      reason = 'CLASSIFIER_UNAVAILABLE'
    }
    if (node) {
      const applied = await this.prisma.$transaction(async (tx) => {
        const currentSource = await tx.mistakeSource.findFirst({ where: { mistakeId: id, eligibility: 'ACTIVE' } })
        if (!currentSource) {
          await tx.mistakeEntry.updateMany({ where: { id, classificationClaimOwner: owner, classificationStatus: 'PENDING' },
            data: { classificationReason: 'SOURCE_NOT_ACTIVE', classificationNextAt: new Date(Date.now() + 60_000),
              classificationClaimedAt: null, classificationClaimOwner: null } })
          return { count: 0 }
        }
        const updated = await tx.mistakeEntry.updateMany({ where: {
          id, classificationClaimOwner: owner, classificationStatus: 'PENDING', status: 'ACTIVE',
        }, data: { subject: node.subject, knowledgePointId: node.knowledgePointId, classificationStatus: 'CLASSIFIED',
          classificationReason: null, classificationRaw: raw, classificationModel: model, version: { increment: 1 },
          classificationClaimedAt: null, classificationClaimOwner: null, classificationNextAt: null } })
        if (updated.count) {
          const saved = await tx.mistakeEntry.findUniqueOrThrow({ where: { id }, select: { version: true, collectedAt: true } })
          await tx.classificationDelivery.create({ data: { id: newId(), childId: entry.childId, mistakeId: id,
            subject: node.subject, knowledgePointId: node.knowledgePointId, sourceType: currentSource.sourceType,
            reportId: currentSource.reportId, frameId: currentSource.frameId, photoId: currentSource.photoId, revision: currentSource.revision,
            version: saved.version, collectedAt: saved.collectedAt } })
        }
        return updated
      })
      if (applied.count) {
        try {
          await this.publishPendingDeliveries()
        } finally {
          await this.index.kick(id, entry.childId)
        }
      }
      return
    }
    // 认不出是结论：落终态后不再进轮询队列，避免每小时重试一次却永远好不了。
    if (TERMINAL_REASONS.has(reason)) {
      await this.prisma.mistakeEntry.updateMany({ where: { id, classificationClaimOwner: owner, classificationStatus: 'PENDING' },
        data: { classificationStatus: 'UNCLASSIFIED', classificationReason: reason, classificationRaw: raw,
          classificationModel: model, classificationClaimedAt: null, classificationClaimOwner: null, classificationNextAt: null } })
      return
    }

    // 可重试故障：指数退避且最多一小时，避免一个拿不到结果的题持续占用唯一模型额度。
    const delay = Math.max(this.providerRetryAt - Date.now(), Math.min(3_600_000, 60_000 * 2 ** Math.min(entry.classificationAttempts - 1, 6)))
    await this.prisma.mistakeEntry.updateMany({ where: { id, classificationClaimOwner: owner, classificationStatus: 'PENDING' },
      data: { classificationReason: reason, classificationRaw: raw, classificationModel: model,
        classificationNextAt: new Date(Date.now() + delay), classificationClaimedAt: null, classificationClaimOwner: null } })
  }
}
