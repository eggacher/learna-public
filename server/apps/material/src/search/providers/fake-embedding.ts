/**
 * 受控 embedding 替身（EMBEDDING_PROVIDER=fake，门禁默认）：按字/词哈希到固定维度
 * 并归一化。保留「共享 token 越多、余弦越近」这个必要性质，让「索引 → 检索」链路
 * 可测且不联网；语义泛化能力由真实模型负责（openai-embedding）。
 *
 * 维度取 1024：教辅 chunk 是词条级短文本，token 数个位数到十几个，256 维桶的
 * 哈希碰撞噪声会盖过「真实共享 1 个 token」的信号（实测 cos 噪声 0.25 vs 信号 0.12，
 * 检索排序翻转）；1024 维把碰撞噪声压低一个量级，短文本区分度才够用。
 */
import type { EmbeddingPort } from '../embedding.port'

export const FAKE_EMBEDDING_DIM = 1024

/** 英文/数字串按字母↔数字边界拆词：孩子混写「unit2」与「Unit 2」共享同一组 token。 */
function splitAlphaDigit(word: string): string[] {
  // 句尾省略号被词匹配吃进（doyoulike...），剥掉才能与查询里的裸词共享 token
  const cleaned = word.replace(/\.+$/, '')
  if (cleaned === '') return []
  const pieces = cleaned.match(/[a-z]+|\d+/g)
  return pieces ?? [cleaned]
}

/** 中文按 1-gram + 2-gram，英文/数字按词（字母数字边界再拆）。 */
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
      tokens.push(...splitAlphaDigit(word))
      index += word.length - 1
    } else if (!/\s/.test(char)) {
      tokens.push(char)
    }
  }
  return tokens
}

/**
 * token 权重按信息密度分层（仿真模型对词元的不同权重）：
 * 英文/数字整词最稀有最具区分度（×3），中文 2-gram 次之（×2），单字/标点最弱（×1）。
 * 不分层时「是什么意思」这类功能字蹭出来的距离会盖过整词命中，排序翻转。
 */
function tokenWeight(token: string): number {
  if (/^[a-z0-9]+$/.test(token) && token.length > 1) return 3
  if (/^[\u4e00-\u9fff]{2}$/.test(token)) return 2
  return 1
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
          vector[hashToken(token) % dim] += tokenWeight(token)
        }
        const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0))
        // 零向量无法算余弦，退化为全 0 并让上层按「无向量」处理
        return norm === 0 ? vector : vector.map((value) => value / norm)
      })
    },
  }
}
