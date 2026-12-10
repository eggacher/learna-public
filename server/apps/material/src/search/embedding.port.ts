/**
 * Embedding 端口（B 步）：向量是可重建的派生数据——提供方失败只影响索引，
 * 不撤销已确认的资料。model + dim 是向量身份：不同模型/维度的向量永不混排比较。
 */
import { createHash } from 'node:crypto'

export const EMBEDDING = Symbol('MATERIAL_EMBEDDING')

export interface EmbeddingPort {
  /** 供应商与模型标识，落库用于「不混版本」判断 */
  readonly model: string
  readonly dim: number
  /** 批量向量化；顺序与入参一致 */
  embed(texts: string[]): Promise<number[][]>
}

/** 输入 hash：内容没变就不必重新向量化（重建时可复用）。 */
export function embeddingInputHash(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 32)
}
