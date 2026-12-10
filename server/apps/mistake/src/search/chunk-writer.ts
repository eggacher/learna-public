/** 语义块落库：写入新代次并切换，向量细节由 vector 模块提供。 */
import { newId } from '@server/http'
import type { Prisma } from '../generated/client'
import { embeddingInputHash } from './embedding.port'
import { toVectorLiteral } from './vector'
import type { SemanticChunk } from './chunker'

export interface ChunkWriteContext {
  mistakeId: string
  childId: string
  strategyVersion: string
  model: string
  dim: number
  subject: string
  knowledgePointPath: string
  chunks: SemanticChunk[]
  inputs: string[]
  vectors: number[][]
}

/** 写入并切换同事务内完成；任何失败不落半套块。 */
export async function writeChunkGeneration(tx: Prisma.TransactionClient, context: ChunkWriteContext): Promise<void> {
  const last = await tx.mistakeChunk.findFirst({
    where: { mistakeId: context.mistakeId, strategyVersion: context.strategyVersion },
    orderBy: { generation: 'desc' },
    select: { generation: true },
  })
  const generation = (last?.generation ?? 0) + 1

  const rows = context.chunks.map((chunk, order) => ({
    chunk,
    chunkId: newId(),
    input: context.inputs[order]!,
    vector: context.vectors[order]!,
  }))

  // 先停用旧代次（同题同策略），再写新代次，最后统一置为有效
  await tx.mistakeChunk.updateMany({
    where: { mistakeId: context.mistakeId, strategyVersion: context.strategyVersion },
    data: { isActive: false },
  })

  for (const row of rows) {
    await tx.mistakeChunk.create({
      data: {
        id: row.chunkId,
        mistakeId: context.mistakeId,
        childId: context.childId,
        chunkIndex: row.chunk.index,
        chunkType: row.chunk.type,
        text: row.chunk.text,
        textHash: row.chunk.textHash,
        subject: context.subject,
        knowledgePointPath: context.knowledgePointPath,
        strategyVersion: context.strategyVersion,
        generation,
        isActive: true,
      },
    })
  }

  // 回填父子关系：按 index 映射成 chunkId
  const byIndex = new Map(rows.map((row) => [row.chunk.index, row.chunkId]))
  for (const row of rows) {
    if (row.chunk.parentIndex === null) continue
    const parentId = byIndex.get(row.chunk.parentIndex)
    if (!parentId) continue
    await tx.mistakeChunk.update({ where: { id: row.chunkId }, data: { parentChunkId: parentId } })
  }

  // 向量走原生 SQL：Prisma 不支持 vector 类型
  for (const row of rows) {
    await tx.$executeRaw`
      INSERT INTO mistake."MistakeChunkVector"
        ("chunkId", "childId", "mistakeId", "model", "dim", "inputHash", "strategyVersion", "embedding")
      VALUES (${row.chunkId}::text, ${context.childId}::text, ${context.mistakeId}::text, ${context.model}::text, ${context.dim}::int,
              ${embeddingInputHash([row.input])}::text, ${context.strategyVersion}::text, ${toVectorLiteral(row.vector)}::vector)
    `
  }
}
