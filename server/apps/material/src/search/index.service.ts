/**
 * 确认后索引：CONFIRMED 资料的条目 → 拼文本 → 向量化 → 重写 chunks。
 * 索引是派生数据：embedding 失败只把 chunk 标 FAILED（indexStatus 透出），
 * 不影响已确认的资料与听写词表（听走精确过滤不经向量）。
 *
 * 写入策略：整资料覆盖（先删旧 chunk 再写新 chunk，同一事务）——CONFIRMED 后
 * 条目冻结，重跑索引（换模型/手工重建）不会出现新旧混排。
 */
import { Inject, Injectable } from '@nestjs/common'
import { logger } from '@server/log'
import { PrismaService } from '../prisma/prisma.module'
import { EMBEDDING, type EmbeddingPort } from './embedding.port'
import { entryChunksOf, kindOf } from './entry-text'
import { toVectorLiteral } from './vector'

/** chunk 文本带板块名前缀；无板块（历史数据）保持原样。 */
function prependSectionLabel(label: string | undefined, text: string): string {
  if (!label) return text
  return `${label}：${text}`
}

/** model:dim 组成 tag：换模型后旧向量不与新查询混排。 */
export function modelTagOf(model: string, dim: number): string {
  return `${model}:${dim}`
}

@Injectable()
export class MaterialIndexService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(EMBEDDING) private readonly embedding: EmbeddingPort,
  ) {}

  get modelTag(): string {
    return modelTagOf(this.embedding.model, this.embedding.dim)
  }

  /** 确认后立即触发；失败由 worker 轮询兜底。 */
  async kick(materialId: string): Promise<void> {
    try {
      await this.index(materialId)
    } catch (error) {
      logger.warn('[material] index failed', materialId, error)
    }
  }

  async index(materialId: string): Promise<{ status: 'READY' | 'FAILED' | 'SKIPPED'; errorCode?: string }> {
    const material = await this.prisma.material.findFirst({
      where: { id: materialId, status: 'CONFIRMED' },
      include: { entries: true, sections: true },
    })
    // 未确认或已删除：索引无意义，直接跳过（worker 不再重试）
    if (!material) return { status: 'SKIPPED', errorCode: 'MATERIAL_NOT_CONFIRMED' }

    // 板块 label 进 chunk 文本：孩子常按单元问（「unit4 的单词」），不带 label 搜不到板块
    const sectionLabelOf = new Map(material.sections.map((section) => [section.id, section.label]))
    const chunks = material.entries.flatMap((entry) =>
      entryChunksOf(kindOf(entry.kind), entry.payload as never).map((piece) => ({
        entryId: entry.id,
        childId: material.childId,
        chunkIndex: piece.chunkIndex,
        text: prependSectionLabel(sectionLabelOf.get(entry.sectionId), piece.text),
      })),
    )
    if (chunks.length === 0) return { status: 'SKIPPED', errorCode: 'MATERIAL_NO_ENTRIES' }

    let vectors: number[][]
    try {
      vectors = await this.embedding.embed(chunks.map((piece) => piece.text))
    } catch (error) {
      const errorCode = error instanceof Error ? error.message : 'MATERIAL_EMBEDDING_UNAVAILABLE'
      // 只影响索引：把本资料的 chunk 统一落 FAILED（保留旧向量会被 modelTag 过滤掉，
      // 但为了 indexStatus 直观，直接清掉旧块写 FAILED 占位）
      await this.prisma.materialChunk.deleteMany({ where: { materialId } })
      await this.prisma.materialChunk.create({
        data: {
          id: `failed-${materialId}`,
          entryId: material.entries[0]!.id,
          materialId,
          childId: material.childId,
          text: '',
          status: 'FAILED',
          modelTag: this.modelTag,
        },
      })
      logger.warn('[material] embedding failed', materialId, errorCode)
      return { status: 'FAILED', errorCode }
    }

    await this.writeChunks(materialId, material.childId, chunks, vectors)
    return { status: 'READY' }
  }

  /** 整资料覆盖写入；向量走原生 SQL（Prisma 不支持 vector 类型）。 */
  private async writeChunks(
    materialId: string,
    childId: string,
    chunks: { entryId: string; chunkIndex: number; text: string }[],
    vectors: number[][],
  ): Promise<void> {
    const tag = this.modelTag
    await this.prisma.$transaction(async (tx) => {
      await tx.materialChunk.deleteMany({ where: { materialId } })
      for (const [index, piece] of chunks.entries()) {
        const chunkId = `${materialId}-${index}`
        await tx.materialChunk.create({
          data: {
            id: chunkId,
            entryId: piece.entryId,
            materialId,
            childId,
            text: piece.text,
            status: 'READY',
            modelTag: tag,
          },
        })
        const vector = vectors[index] ?? []
        // vector 类型装在 mistake schema（库级扩展只能装一次，material 复用）：
        // 运行时连接 search_path 不含 mistake，cast 必须带 schema 限定
        await tx.$executeRaw`
          UPDATE material."MaterialChunk"
          SET "embedding" = ${toVectorLiteral(vector)}::mistake.vector
          WHERE "id" = ${chunkId}
        `
      }
    })
  }
}
