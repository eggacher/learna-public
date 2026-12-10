/**
 * 语义索引的建立与切换（R 小步）。
 *
 * 三条与卡片对齐的关键取舍：
 * 1. 索引是派生数据：embedding 失败只把索引任务标 FAILED，正式错题与收录状态不动；
 * 2. 切换是「整代切换」：新块先写全，再在同一事务里把旧代 isActive=false、新代置 true，
 *    不出现「一半旧块一半新块」的中间态；
 * 3. 身份是 (strategyVersion, model, dim)：任一维度变化都产生新任务与新代次，
 *    查询永远按当前身份过滤，新旧向量不会混排。
 */
import { Inject, Injectable, Logger } from '@nestjs/common'
import { newId } from '@server/http'
import { runWithObservation } from '@server/llm'
import { LlmObservationService } from '../observability/llm-observation.service'
import { PrismaService } from '../prisma/prisma.module'
import type { Prisma } from '../generated/client'
import { EMBEDDING, type EmbeddingPort } from './embedding.port'
import { writeChunkGeneration } from './chunk-writer'
import {
  CHUNK_STRATEGY_VERSION,
  chunkQuestion,
  embeddingInputOf,
  type SemanticChunk,
} from './chunker'

export interface IndexOutcome {
  status: 'READY' | 'FAILED' | 'SKIPPED'
  chunkCount?: number
  errorCode?: string
}

@Injectable()
export class SemanticIndexService {
  private readonly logger = new Logger('SemanticIndex')

  constructor(
    private readonly prisma: PrismaService,
    @Inject(EMBEDDING) private readonly embedding: EmbeddingPort,
    private readonly observation?: LlmObservationService,
  ) {}

  get identity(): { strategyVersion: string; model: string; dim: number } {
    return {
      strategyVersion: CHUNK_STRATEGY_VERSION,
      model: this.embedding.model,
      dim: this.embedding.dim,
    }
  }

  /** 收录成功后登记索引任务。幂等：同题同身份只保留一个任务。 */
  async enqueue(mistakeId: string, childId: string): Promise<void> {
    const classified = await this.prisma.mistakeEntry.findFirst({ where: { id: mistakeId, childId, knowledgePointId: { not: null } }, select: { id: true } })
    if (!classified) {
      return
    }
    const { strategyVersion, model, dim } = this.identity
    // 已 READY 的不重复排队；FAILED 的允许重试（重新收录/重建时再排一次）
    const existing = await this.prisma.mistakeIndexJob.findUnique({
      where: { mistakeId_strategyVersion_model: { mistakeId, strategyVersion, model } },
    })
    if (existing?.status === 'READY' || existing?.status === 'PENDING' || existing?.status === 'PROCESSING') return

    await this.prisma.mistakeIndexJob.upsert({
      where: { mistakeId_strategyVersion_model: { mistakeId, strategyVersion, model } },
      create: { id: newId(), mistakeId, childId, strategyVersion, model, dim, status: 'PENDING' },
      update: { status: 'PENDING', errorCode: null, claimedAt: null, claimOwner: null },
    })
  }

  /** 重建：切片策略或模型变了，为孩子的全部有效错题重新排队。返回排队数量。 */
  async enqueueRebuild(filter: { childId?: string } = {}): Promise<number> {
    const entries = await this.prisma.mistakeEntry.findMany({
      where: { status: 'ACTIVE', knowledgePointId: { not: null }, ...(filter.childId ? { childId: filter.childId } : {}) },
      select: { id: true, childId: true },
      take: 5000,
    })
    for (const entry of entries) {
      const { strategyVersion, model, dim } = this.identity
      await this.prisma.mistakeIndexJob.upsert({
        where: { mistakeId_strategyVersion_model: { mistakeId: entry.id, strategyVersion, model } },
        create: {
          id: newId(),
          mistakeId: entry.id,
          childId: entry.childId,
          strategyVersion,
          model,
          dim,
          status: 'PENDING',
        },
        // 重建时把已完成的任务也打回 PENDING，但保留原 id 以维持唯一性
        update: { status: 'PENDING', errorCode: null, claimedAt: null, claimOwner: null },
      })
    }
    return entries.length
  }

  /**
   * 记录内容变了但版本没变的场景（存量错因回填）：把当前身份下已建好或在排队的索引打回 PENDING，
   * 返回任务 id 供调用方当场重建（同 IndexWorker.kick 的「登记后立即试一次」）。
   * 不新建任务——没建过索引的题仍归收录/分类链路，FAILED 的留给重建接口。
   * 在途任务被撤销领取后会以「领取失效」退出，不会把旧内容写成 READY。
   */
  async requeueForContentChange(
    tx: Prisma.TransactionClient,
    mistakeId: string,
    childId: string,
  ): Promise<string | null> {
    const { strategyVersion, model } = this.identity
    const requeued = await tx.mistakeIndexJob.updateMany({
      where: { mistakeId, childId, strategyVersion, model, status: { in: ['READY', 'PENDING', 'PROCESSING'] } },
      data: { status: 'PENDING', errorCode: null, claimedAt: null, claimOwner: null },
    })
    if (requeued.count === 0) {
      return null
    }
    const job = await tx.mistakeIndexJob.findUnique({
      where: { mistakeId_strategyVersion_model: { mistakeId, strategyVersion, model } },
      select: { id: true },
    })
    return job?.id ?? null
  }

  /** 处理一个任务：切片 → 向量化 → 整代切换。 */
  async process(jobId: string, claimOwner?: string): Promise<IndexOutcome> {
    const job = await this.prisma.mistakeIndexJob.findUnique({ where: { id: jobId } })
    if (!job) return { status: 'SKIPPED', errorCode: 'MISTAKE_INDEX_JOB_NOT_FOUND' }
    if (claimOwner && (job.status !== 'PROCESSING' || job.claimOwner !== claimOwner)) {
      return { status: 'SKIPPED', errorCode: 'MISTAKE_INDEX_CLAIM_LOST' }
    }
    const claimWhere = { id: job.id, ...(claimOwner ? { status: 'PROCESSING', claimOwner } : {}) }

    const entry = await this.prisma.mistakeEntry.findUnique({
      where: { id: job.mistakeId },
      include: { knowledgePoint: { select: { path: true } } },
    })
    // 错题已被移出或删除：索引不再有意义，直接标记完成避免无限重试
    if (!entry || entry.status !== 'ACTIVE') {
      await this.prisma.mistakeIndexJob.updateMany({
        where: claimWhere,
        data: { status: 'READY', claimedAt: null, claimOwner: null, chunkCount: 0 },
      })
      return { status: 'SKIPPED' }
    }

    const chunks = chunkQuestion({
      question: entry.question,
      studentAnswer: entry.studentAnswer,
      errorReason: entry.errorReason,
      explanation: entry.explanation,
      hasDiagram: entry.hasDiagram,
    })
    const stem = chunks.find((chunk) => chunk.type === 'STEM')?.text ?? null
    // 待分类题先保留业务数据，分类完成后再建立带知识点的语义索引。
    if (!entry.knowledgePoint) {
      // 旧版本可能已经为待分类题排过任务；标记失败使分类完成后 enqueue 能重新排队。
      await this.prisma.mistakeIndexJob.updateMany({ where: claimWhere, data: { status: 'FAILED', errorCode: 'MISTAKE_CLASSIFICATION_PENDING', claimedAt: null, claimOwner: null, chunkCount: 0 } })
      return { status: 'SKIPPED' }
    }
    const knowledgePointPath = entry.knowledgePoint.path
    const inputs = chunks.map((chunk) =>
      embeddingInputOf(chunk, { knowledgePointPath, stem, hasDiagram: entry.hasDiagram }),
    )

    let vectors: number[][]
    try {
      // S19 P0：索引的 embedding 调用挂观测上下文（用错题 id 作 traceId）
      vectors = await runWithObservation(
        { sink: this.observation ?? { save: async () => undefined }, traceId: `mistake-index:${job.mistakeId}` },
        () => this.embedding.embed(inputs),
      )
    } catch (error) {
      const errorCode = error instanceof Error ? error.message : 'MISTAKE_EMBEDDING_UNAVAILABLE'
      // 只影响索引：正式收录、来源资格、检索的业务数据都不动
      await this.prisma.mistakeIndexJob.updateMany({
        where: claimWhere,
        data: { status: 'FAILED', errorCode, claimedAt: null, claimOwner: null },
      })
      this.logger.warn(`索引失败 mistake=${job.mistakeId} code=${errorCode}`)
      return { status: 'FAILED', errorCode }
    }

    if (vectors.length !== chunks.length) {
      await this.prisma.mistakeIndexJob.updateMany({
        where: claimWhere,
        data: { status: 'FAILED', errorCode: 'MISTAKE_EMBEDDING_BAD_RESPONSE', claimedAt: null, claimOwner: null },
      })
      return { status: 'FAILED', errorCode: 'MISTAKE_EMBEDDING_BAD_RESPONSE' }
    }

    // 前置校验与落库在同一事务内完成，查询不会看到半套块。
    await this.prisma.$transaction(async (tx) => {
      // 纠正分类与写入索引共用同一行锁：撤销后不能让慢完成的旧任务重新启用错误索引。
      await tx.$queryRaw`SELECT "id" FROM mistake."MistakeEntry" WHERE "id" = ${job.mistakeId} FOR UPDATE`
      const current = await tx.mistakeEntry.findUnique({
        where: { id: job.mistakeId },
        include: { knowledgePoint: { select: { path: true } } },
      })
      if (!current || current.status !== 'ACTIVE' || current.knowledgePoint?.path !== knowledgePointPath) {
        throw new Error('MISTAKE_CLASSIFICATION_CHANGED')
      }
      // 判图可能在向量生成期间完成；旧内容不能覆盖新标记对应的索引。
      if (current.hasDiagram !== entry.hasDiagram) {
        throw new Error('MISTAKE_DIAGRAM_CHANGED')
      }
      if (claimOwner) {
        const ownedJob = await tx.mistakeIndexJob.findFirst({ where: { id: job.id, status: 'PROCESSING', claimOwner } })
        if (!ownedJob) {
          throw new Error('MISTAKE_INDEX_CLAIM_LOST')
        }
      }
      await writeChunkGeneration(tx, {
        mistakeId: job.mistakeId,
        childId: job.childId,
        strategyVersion: job.strategyVersion,
        model: job.model,
        dim: job.dim,
        subject: entry.subject,
        knowledgePointPath,
        chunks,
        inputs,
        vectors,
      })
    })

    // 分类纠正可能在写入分块后、登记完成前发生；不得覆盖纠正时写入的 FAILED。
    const completed = await this.prisma.mistakeIndexJob.updateMany({
      where: { id: job.id, status: { in: ['PENDING', 'PROCESSING'] }, ...(claimOwner ? { claimOwner } : {}) },
      data: { status: 'READY', errorCode: null, claimedAt: null, claimOwner: null, chunkCount: chunks.length },
    })
    if (!completed.count) {
      return { status: 'SKIPPED', errorCode: 'MISTAKE_CLASSIFICATION_CHANGED' }
    }
    return { status: 'READY', chunkCount: chunks.length }
  }
}
