/**
 * 混合检索（R 小步）。
 *
 * 顺序固定为：资格约束 → 两路召回 → RRF 融合 → 可开关精排 → 回取父题。
 * 两个「不能」：
 * - 不能先跨孩子召回再由模型过滤（资格与 childId 必须先进查询条件）；
 * - 不能把两路原始分数直接相加（量纲不同，只用名次做 RRF）。
 *
 * 降级策略：embedding 不可用时只跑关键词路，并在响应里标明实际走过的路；
 * 关键词路也出错就报错，不伪装成「没有错题」。
 */
import { Inject, Injectable, Logger } from '@nestjs/common'
import type {
  MistakeSearchDegradeReason,
  MistakeSearchHit,
  MistakeSearchRoute,
  MistakeSourceRef,
  SearchMistakesResponse,
} from '@learna/contracts'
import { runWithObservation } from '@server/llm'
import { LlmObservationService } from '../observability/llm-observation.service'
import { PrismaService } from '../prisma/prisma.module'
import { STORAGE, type StoragePort } from '../storage/storage.port'
import { EMBEDDING, type EmbeddingPort } from './embedding.port'
import { RERANK, type RerankCandidate, type RerankPort } from './rerank.port'
import { applyRerankWithKeep } from './providers/rerank-providers'

/** RRF 的平滑常数：越小越偏向头部名次。60 是常用折中值。 */
const RRF_K = 60
/** 单路召回上限与进入精排的上限（精排要限候选，避免浪费预算）。 */
const ROUTE_LIMIT = 30
const RERANK_LIMIT = 12
/** 图片签名地址有效期：与详情/列表一致，过期需重新查询。 */
const SIGNED_URL_TTL_SEC = 600

/** 契约里的类型是唯一来源（packages/contracts），这里只做别名，避免两处漂移。 */
export type SearchHit = MistakeSearchHit
export type SearchResult = SearchMistakesResponse

@Injectable()
export class SemanticSearchService {
  private readonly logger = new Logger('SemanticSearch')

  constructor(
    private readonly prisma: PrismaService,
    @Inject(EMBEDDING) private readonly embedding: EmbeddingPort,
    @Inject(RERANK) private readonly rerank: RerankPort,
    @Inject(STORAGE) private readonly storage: StoragePort,
    private readonly observation?: LlmObservationService,
  ) {}

  async search(childId: string, query: string, limit = 10): Promise<SearchResult> {
    const trimmed = query.trim()
    if (!trimmed) {
      return emptyResult()
    }

    const degradedReasons: MistakeSearchDegradeReason[] = []
    const queryVector = await this.tryEmbed(trimmed)
    const routes: MistakeSearchRoute[] = []

    // 关键词路是底线：它挂了直接抛错，不能返回空结果装作「没有错题」
    const keywordRows = await this.keywordRoute(childId, trimmed)
    if (keywordRows.length > 0) routes.push('FULLTEXT')

    let vectorRows: { chunkId: string }[] = []
    if (queryVector) {
      vectorRows = await this.vectorRoute(childId, queryVector)
      if (vectorRows.length > 0) routes.push('VECTOR')
    } else {
      degradedReasons.push('EMBEDDING_UNAVAILABLE')
    }

    const fused = fuseByRrf(keywordRows, vectorRows)
    const candidates = await this.loadCandidates(childId, [...fused.keys()].slice(0, RERANK_LIMIT))

    let order = candidates.map((candidate) => candidate.chunkId)
    let rerankApplied = false
    let rerankDegraded = false
    let rerankReason: MistakeSearchDegradeReason | undefined
    let rerankModel: string | undefined

    if (this.rerank.name !== 'off' && candidates.length > 1) {
      const rerankInput: RerankCandidate[] = candidates.map((candidate) => ({
        chunkId: candidate.chunkId,
        text: candidate.text,
        knowledgePointPath: candidate.knowledgePointPath,
        fusedRank: candidate.fusedRank,
      }))
      try {
        // S19 P0：精排调用挂观测上下文
        order = applyRerankWithKeep(
          await runWithObservation(
            { sink: this.observation ?? { save: async () => undefined }, traceId: `mistake-search:${childId}` },
            () => this.rerank.rerank(trimmed, rerankInput),
          ),
          rerankInput,
        )
        rerankApplied = true
        rerankModel = this.rerank.name
      } catch (error) {
        // 精排失败降级回融合顺序：用户必须仍能看到结果
        rerankDegraded = true
        rerankReason = toDegradeReason(error)
        degradedReasons.push(rerankReason)
        this.logger.warn(`精排降级：${rerankReason}`)
      }
    } else if (this.rerank.name === 'off') {
      // 显式区分「没开」与「开了失败」，排障时不至于误判
      rerankReason = 'RERANK_DISABLED'
    }

    const hits = await this.buildHits(childId, order.slice(0, limit), candidates, fused)
    const indexStatus = await this.indexStatusOf(childId)
    return {
      hits,
      routes,
      rerank: {
        applied: rerankApplied,
        degraded: rerankDegraded,
        ...(rerankReason ? { reason: rerankReason } : {}),
        ...(rerankModel ? { modelVersion: rerankModel } : {}),
      },
      indexStatus,
      degradedReasons,
    }
  }

  /** 索引整体状态：有任务失败就不声称 READY，避免下游以为检索是完整的。 */
  private async indexStatusOf(childId: string): Promise<'READY' | 'PARTIAL' | 'UNAVAILABLE'> {
    const [ready, failed] = await Promise.all([
      this.prisma.mistakeIndexJob.count({ where: { childId, status: 'READY' } }),
      this.prisma.mistakeIndexJob.count({ where: { childId, status: 'FAILED' } }),
    ])
    if (ready === 0) return failed > 0 ? 'UNAVAILABLE' : 'PARTIAL'
    return failed > 0 ? 'PARTIAL' : 'READY'
  }

  /** 查询向量化；失败返回 null 由调用方降级到关键词路。 */
  private async tryEmbed(query: string): Promise<number[] | null> {
    try {
      const [vector] = await runWithObservation(
        { sink: this.observation ?? { save: async () => undefined }, traceId: 'mistake-search' },
        () => this.embedding.embed([query]),
      )
      return vector && vector.some((value) => value !== 0) ? vector : null
    } catch (error) {
      this.logger.warn(`query embedding 失败，降级关键词路：${error instanceof Error ? error.message : error}`)
      return null
    }
  }

  /**
   * 向量路：pgvector 余弦距离。
   * 必须按 model + dim 过滤，否则不同模型的向量会被放在同一空间里比较。
   */
  private async vectorRoute(childId: string, vector: number[]): Promise<{ chunkId: string }[]> {
    const literal = `[${vector.join(',')}]`
    return this.prisma.$queryRaw<{ chunkId: string }[]>`
      SELECT c."id" AS "chunkId"
      FROM mistake."MistakeChunk" c
      JOIN mistake."MistakeChunkVector" v ON v."chunkId" = c."id"
      JOIN mistake."MistakeEntry" e ON e."id" = c."mistakeId"
      WHERE c."childId" = ${childId}
        AND c."isActive" = true
        AND v."model" = ${this.embedding.model}
        AND v."dim" = ${this.embedding.dim}
        AND e."status" = 'ACTIVE'
        AND EXISTS (
          SELECT 1 FROM mistake."MistakeSource" s
          WHERE s."mistakeId" = e."id" AND s."eligibility" = 'ACTIVE'
        )
      ORDER BY v."embedding" <=> ${literal}::vector
      LIMIT ${ROUTE_LIMIT}
    `
  }

  /**
   * 关键词路：pg_trgm 相似度。
   * 中文没有词边界，三元组比 tsvector 更能命中数字、符号与术语；
   * 相似度为 0 的块直接排除，避免「什么都能召回一点」。
   */
  private async keywordRoute(childId: string, query: string): Promise<{ chunkId: string }[]> {
    return this.prisma.$queryRaw<{ chunkId: string }[]>`
      SELECT c."id" AS "chunkId"
      FROM mistake."MistakeChunk" c
      JOIN mistake."MistakeEntry" e ON e."id" = c."mistakeId"
      WHERE c."childId" = ${childId}
        AND c."isActive" = true
        AND e."status" = 'ACTIVE'
        AND EXISTS (
          SELECT 1 FROM mistake."MistakeSource" s
          WHERE s."mistakeId" = e."id" AND s."eligibility" = 'ACTIVE'
        )
        AND similarity(c."text", ${query}) > 0
      ORDER BY similarity(c."text", ${query}) DESC
      LIMIT ${ROUTE_LIMIT}
    `
  }

  /** 取候选块的正文与所属题信息，供精排与回取父题使用。 */
  private async loadCandidates(childId: string, chunkIds: string[]): Promise<
    { chunkId: string; text: string; knowledgePointPath: string; mistakeId: string; chunkType: string; fusedRank: number }[]
  > {
    if (chunkIds.length === 0) return []
    const rows = await this.prisma.mistakeChunk.findMany({
      where: { id: { in: chunkIds }, childId, isActive: true },
      select: { id: true, text: true, knowledgePointPath: true, mistakeId: true, chunkType: true },
    })
    const byId = new Map(rows.map((row) => [row.id, row]))
    return chunkIds
      .map((chunkId, rank) => {
        const row = byId.get(chunkId)
        if (!row) return null
        return {
          chunkId: row.id,
          text: row.text,
          knowledgePointPath: row.knowledgePointPath,
          mistakeId: row.mistakeId,
          chunkType: row.chunkType,
          fusedRank: rank,
        }
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item))
  }

  /** 回取父题：一次查全，避免逐块 N+1；资格在 SQL 里已经过滤过一次，这里再兜一层。 */
  private async buildHits(
    childId: string,
    chunkIds: string[],
    candidates: {
      chunkId: string
      mistakeId: string
      chunkType: string
      fusedRank: number
      text: string
    }[],
    fusedScores: Map<string, number>,
  ): Promise<SearchHit[]> {
    if (chunkIds.length === 0) return []

    const candidateById = new Map(candidates.map((candidate) => [candidate.chunkId, candidate]))
    const mistakeIds = [
      ...new Set(chunkIds.map((chunkId) => candidateById.get(chunkId)?.mistakeId).filter(Boolean)),
    ] as string[]

    // 一次查全父题，避免逐块 N+1；资格在这里再兜一层（SQL 已过滤过）
    const entries = await this.prisma.mistakeEntry.findMany({
      where: { id: { in: mistakeIds }, childId, status: 'ACTIVE' },
      include: {
        knowledgePoint: { select: { id: true, path: true, label: true } },
        sources: { select: { eligibility: true, sourceType: true, reportId: true, frameId: true, photoId: true, revision: true } },
      },
    })
    const entryById = new Map(
      entries
        .filter((entry) => entry.sources.some((source) => source.eligibility === 'ACTIVE'))
        .map((entry) => [entry.id, entry]),
    )

    // 题干块：命中子问/解析时补上下文，避免只看到半句
    const stems = await this.prisma.mistakeChunk.findMany({
      where: { mistakeId: { in: [...entryById.keys()] }, chunkType: 'STEM', isActive: true },
      select: { mistakeId: true, text: true },
    })
    const stemByMistake = new Map(stems.map((stem) => [stem.mistakeId, stem.text]))

    const chunks = await this.prisma.mistakeChunk.findMany({
      where: { id: { in: chunkIds } },
      select: { id: true, text: true, chunkType: true, generation: true },
    })
    const chunkById = new Map(chunks.map((chunk) => [chunk.id, chunk]))

    const hits: SearchHit[] = []
    for (const chunkId of chunkIds) {
      const candidate = candidateById.get(chunkId)
      if (!candidate) continue
      const entry = entryById.get(candidate.mistakeId)
      const chunk = chunkById.get(chunkId)
      if (!entry || !chunk || !entry.knowledgePoint) continue

      // 来源引用取第一个 ACTIVE 来源：S8 需要它定位原题/原图
      const source = entry.sources.find((item) => item.eligibility === 'ACTIVE')!
      const sourceRef: MistakeSourceRef = {
        type: source.sourceType as MistakeSourceRef['type'],
        ...(source.reportId ? { reportId: source.reportId } : {}),
        ...(source.frameId ? { frameId: source.frameId } : {}),
        ...(source.photoId ? { photoId: source.photoId } : {}),
        revision: source.revision,
      }

      hits.push({
        mistakeId: entry.id,
        chunkId,
        chunkType: chunk.chunkType as SearchHit['chunkType'],
        // 代次即内容版本：重建后旧代次结果不会被误当成新结果
        contentVersion: chunk.generation,
        excerpt: chunk.text,
        sourceRef,
        question: entry.question,
        knowledgePoint: {
          knowledgePointId: entry.knowledgePoint.id,
          path: entry.knowledgePoint.path,
          label: entry.knowledgePoint.label,
        },
        stem: chunk.chunkType === 'STEM' ? null : (stemByMistake.get(entry.id) ?? null),
        hasDiagram: entry.hasDiagram,
        eligibility: 'ACTIVE',
        imageUrl: entry.imageStorageKey
          ? this.storage.signedUrl(entry.imageStorageKey, SIGNED_URL_TTL_SEC)
          : null,
      })
      // 融合分只用于内部排序与观测，不塞进契约字段以免被误当相似度
      void fusedScores.get(chunkId)
    }
    return hits
  }
}

/** 空查询的直接返回：不返回全量，相似搜索不是列表接口。 */
export function emptyResult(): SearchResult {
  return {
    hits: [],
    routes: [],
    rerank: { applied: false, degraded: false, reason: 'RERANK_DISABLED' },
    indexStatus: 'READY',
    degradedReasons: [],
  }
}

/** 把适配器抛出的错误码收敛到契约里的枚举，不透传供应商原文。 */
export function toDegradeReason(error: unknown): MistakeSearchDegradeReason {
  const message = error instanceof Error ? error.message : ''
  if (message.includes('TIMEOUT')) return 'RERANK_TIMEOUT'
  if (message.includes('NOT_CONFIGURED')) return 'RERANK_UNAVAILABLE'
  if (message.includes('INVALID')) return 'RERANK_INVALID_RESPONSE'
  return 'RERANK_UNAVAILABLE'
}

/** RRF 融合：只用名次，不用原始分数（量纲不同，不能相加）。 */
export function fuseByRrf(
  keywordRows: { chunkId: string }[],
  vectorRows: { chunkId: string }[],
): Map<string, number> {
  const scores = new Map<string, number>()
  const add = (rows: { chunkId: string }[]) => {
    rows.forEach((row, rank) => {
      scores.set(row.chunkId, (scores.get(row.chunkId) ?? 0) + 1 / (RRF_K + rank + 1))
    })
  }
  add(keywordRows)
  add(vectorRows)
  // 按融合分降序返回，Map 保持插入顺序即为结果顺序
  return new Map([...scores.entries()].sort((a, b) => b[1] - a[1]))
}
