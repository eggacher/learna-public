/**
 * 教辅检索（internal）：双路设计（ADR-0003 D4/D5 白话版）。
 * - exact 路：section + kind 两级精确过滤直查条目——听写词表走这里，
 *   词表完备性靠 SQL 保证，绝不用 top-K 截断的向量近似；
 * - semantic 路：向量近邻——服务「哪个单词是『负责』」这类模糊语义问法；
 *   embedding 不可用时降级为关键词 LIKE（indexStatus=UNAVAILABLE + 降级原因透出），
 *   不把「服务降级」谎报为「没资料」。
 */
import { Inject, Injectable } from '@nestjs/common'
import { excerptOf, entryChunksOf, kindOf } from './entry-text'
import { EMBEDDING, type EmbeddingPort } from './embedding.port'
import { PrismaService } from '../prisma/prisma.module'
import type { MaterialSearchHit, MaterialSearchResponse } from '@learna/contracts'

const SEMANTIC_TOP_K = 8

export interface MaterialSearchInput {
  childId: string
  query: string
  /** 精确过滤（听写）：板块 label 与条目 kind；向量路也可带 kind 收窄 */
  sectionLabel?: string
  kind?: string
  /** exact 只走 SQL 精确路（听写词表）；缺省双路融合 */
  mode?: 'semantic' | 'exact'
}

@Injectable()
export class MaterialSearchService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(EMBEDDING) private readonly embedding: EmbeddingPort,
  ) {}

  async search(input: MaterialSearchInput): Promise<MaterialSearchResponse> {
    const degradedReasons: string[] = []
    const routes: MaterialSearchResponse['routes'] = []

    if (input.mode === 'exact') {
      const hits = await this.searchExact(input.childId, input.sectionLabel, input.kind)
      routes.push('exact')
      return { hits, routes, indexStatus: 'READY', degradedReasons }
    }

    // semantic 路：有资料才走；「孩子还没入过任何资料」是常态（UNAVAILABLE 无降级原因），
    // 不走关键词兜底——tutor 端据此把它判成 NONE（没资料）而不是「服务坏了」
    let semanticHits: MaterialSearchHit[] = []
    const childIndexStatus = await this.childIndexStatus(input.childId)
    if (childIndexStatus === 'READY' || childIndexStatus === 'PARTIAL') {
      try {
        semanticHits = await this.searchSemantic(input)
        routes.push('semantic')
      } catch (error) {
        const reason = error instanceof Error ? error.message : 'MATERIAL_EMBEDDING_UNAVAILABLE'
        degradedReasons.push(reason)
      }
    }
    if (childIndexStatus === 'PARTIAL') {
      degradedReasons.push('MATERIAL_INDEX_PARTIAL')
    }
    if (routes.length === 0 && childIndexStatus !== 'UNAVAILABLE') {
      // 向量路没走成（索引没建好/供应商故障）：关键词兜底，透出降级原因
      semanticHits = await this.searchKeyword(input.childId, input.query, input.kind)
      degradedReasons.push('MATERIAL_SEMANTIC_DEGRADED_TO_KEYWORD')
    }

    // exact 路只在有明确过滤意图（板块/kind 参数）时参与融合——它是无 query 的全量直查，
    // 纯文本问法若也融合会把全词表灌进前列，把语义命中挤出窗口（词表一大必现）
    let exactHits: MaterialSearchHit[] = []
    if (input.sectionLabel !== undefined || input.kind !== undefined) {
      exactHits = await this.searchExact(input.childId, input.sectionLabel, input.kind)
      routes.push('exact')
    }
    const merged = [...exactHits, ...semanticHits]
    // 同条目去重（exact 与向量都命中时保留 exact 语义）
    const seen = new Set<string>()
    const hits = merged.filter((hit) => {
      if (seen.has(hit.entryId)) return false
      seen.add(hit.entryId)
      return true
    })
    return { hits: hits.slice(0, SEMANTIC_TOP_K * 2), routes, indexStatus: childIndexStatus, degradedReasons }
  }

  /** 听写精确路：板块 + kind 直查条目（完整词表，无截断）。 */
  private async searchExact(childId: string, sectionLabel: string | undefined, kind: string | undefined): Promise<MaterialSearchHit[]> {
    const entries = await this.prisma.materialEntry.findMany({
      where: {
        material: { childId, status: 'CONFIRMED' },
        ...(kind ? { kind } : {}),
        ...(sectionLabel ? { section: { label: { equals: sectionLabel, mode: 'insensitive' } } } : {}),
      },
      include: { section: { select: { label: true } } },
      orderBy: [{ materialId: 'asc' }, { section: { order: 'asc' } }, { order: 'asc' }],
      take: 500,
    })
    return entries.map((entry) => ({
      entryId: entry.id,
      materialId: entry.materialId,
      sectionId: entry.sectionId,
      sectionLabel: entry.section.label,
      kind: kindOf(entry.kind),
      excerpt: entryTextOf(entry.kind, entry.payload),
      score: null,
    }))
  }

  /** 语义路：pgvector 余弦近邻，按孩子隔离。 */
  private async searchSemantic(input: MaterialSearchInput): Promise<MaterialSearchHit[]> {
    const [queryVector] = await this.embedding.embed([input.query])
    const vectorLiteral = `[${queryVector!.map((value) => (Number.isFinite(value) ? value : 0)).join(',')}]`
    // ::mistake.vector 同 writeChunks：扩展类型在 mistake schema，运行时须限定 cast；
    // <=> 运算符也装在 mistake schema（随 extension），search_path 不含它时裸写 <=> 解析不到，
    // 必须用 OPERATOR(mistake.<=>) 全限定——此前一直静默降级 LIKE，向量路从未真正跑通过
    const rows = await this.prisma.$queryRaw<{ entryId: string; text: string; distance: number }[]>`
      SELECT c."entryId" AS "entryId", c."text" AS text,
             c."embedding" OPERATOR(mistake.<=>) ${vectorLiteral}::mistake.vector AS distance
      FROM material."MaterialChunk" c
      JOIN material."Material" m ON m."id" = c."materialId"
      WHERE c."childId" = ${input.childId} AND c."status" = 'READY' AND c."embedding" IS NOT NULL
        AND m."status" = 'CONFIRMED'
      ORDER BY c."embedding" OPERATOR(mistake.<=>) ${vectorLiteral}::mistake.vector
      LIMIT ${SEMANTIC_TOP_K}
    `
    // 带向量分 → 回查条目元数据组装 hits
    if (rows.length === 0) return []
    const entryIds = rows.map((row) => row.entryId)
    const entries = await this.prisma.materialEntry.findMany({
      where: { id: { in: entryIds }, material: { childId: input.childId }, ...(input.kind ? { kind: input.kind } : {}) },
      include: { section: { select: { label: true } } },
    })
    const byId = new Map(entries.map((entry) => [entry.id, entry]))
    return rows
      .filter((row) => byId.has(row.entryId))
      .map((row) => {
        const entry = byId.get(row.entryId)!
        return {
          entryId: entry.id,
          materialId: entry.materialId,
          sectionId: entry.sectionId,
          sectionLabel: entry.section.label,
          kind: kindOf(entry.kind),
          excerpt: excerptOf(row.text),
          score: Number(row.distance),
        }
      })
  }

  /** 降级关键词路：chunk 文本 LIKE；教辅条目词大多出现在文本里，够兜底。 */
  private async searchKeyword(childId: string, query: string, kind: string | undefined): Promise<MaterialSearchHit[]> {
    const keyword = query.replace(/[%_]/g, '').trim().slice(0, 40)
    if (keyword === '') return []
    const chunks = await this.prisma.materialChunk.findMany({
      where: {
        childId,
        status: 'READY',
        text: { contains: keyword, mode: 'insensitive' },
        material: { status: 'CONFIRMED' },
      },
      take: SEMANTIC_TOP_K,
      include: { entry: { include: { section: { select: { label: true } } } } },
    })
    return chunks
      .filter((chunk) => !kind || chunk.entry.kind === kind)
      .map((chunk) => ({
        entryId: chunk.entryId,
        materialId: chunk.materialId,
        sectionId: chunk.entry.sectionId,
        sectionLabel: chunk.entry.section.label,
        kind: kindOf(chunk.entry.kind),
        excerpt: excerptOf(chunk.text),
        score: null,
      }))
  }

  /** 孩子级索引完成度：CONFIRMED 资料都建了 READY chunk 视为 READY。 */
  private async childIndexStatus(childId: string): Promise<'READY' | 'PARTIAL' | 'UNAVAILABLE'> {
    const confirmedCount = await this.prisma.material.count({ where: { childId, status: 'CONFIRMED' } })
    if (confirmedCount === 0) return 'UNAVAILABLE'
    const indexedCount = await this.prisma.material.count({
      where: { childId, status: 'CONFIRMED', chunks: { some: { status: 'READY' } } },
    })
    return indexedCount >= confirmedCount ? 'READY' : 'PARTIAL'
  }
}

/** 条目拼可读文本（exact 路无 chunk，直接从 payload 拼）。 */
function entryTextOf(kind: string, payload: unknown): string {
  const chunks = entryChunksOf(kindOf(kind), payload as never)
  return excerptOf(chunks.map((piece) => piece.text).join('；'))
}
