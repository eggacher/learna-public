/**
 * 受控 embedding 替身：按字/词哈希到固定维度并归一化。
 *
 * 用途是让「索引 → 检索 → 融合」整条链路可测且不联网，不冒充真实语义能力。
 * 它保留了「共享 token 越多、余弦越近」这个必要性质，因此融合、排序、阈值这些
 * 逻辑能被真实验证；语义泛化能力仍由真实模型负责（见 openai-embedding.ts）。
 */
import type { EmbeddingPort } from '../embedding.port'

export const FAKE_EMBEDDING_DIM = 256

/** 中文按 1-gram + 2-gram，英文/数字按词，能覆盖「同词不同序」与专有符号。 */
export function tokenizeForEmbedding(text: string): string[] {
  const normalized = text.toLowerCase().replace(/\s+/g, '')
  const tokens: string[] = []
  for (let index = 0; index < normalized.length; index += 1) {
    const char = normalized[index]!
    if (/[\u4e00-\u9fff]/.test(char)) {
      tokens.push(char)
      if (index + 1 < normalized.length && /[\u4e00-\u9fff]/.test(normalized[index + 1]!)) {
        tokens.push(normalized.slice(index, index + 2))
      }
    } else if (/[a-z0-9]/.test(char)) {
      const word = normalized.slice(index).match(/^[a-z0-9.]+/)![0]
      tokens.push(word)
      index += word.length - 1
    } else if (!/\s/.test(char)) {
      tokens.push(char)
    }
  }
  return tokens
}

function hashToken(token: string): number {
  let hash = 2166136261
  for (let index = 0; index < token.length; index += 1) {
    hash ^= token.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return Math.abs(hash)
}

export function createFakeEmbedding(dim = FAKE_EMBEDDING_DIM): EmbeddingPort {
  return {
    model: 'fake-hash-v1',
    dim,
    async embed(texts) {
      return texts.map((text) => {
        const vector = new Array<number>(dim).fill(0)
        for (const token of tokenizeForEmbedding(text)) {
          vector[hashToken(token) % dim] += 1
        }
        const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0))
        // 零向量无法算余弦，退化为全 0 并让上层按「无向量」处理
        return norm === 0 ? vector : vector.map((value) => value / norm)
      })
    },
  }
}
