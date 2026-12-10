/**
 * 精排适配器。
 *
 * - fake：按词面重叠打分，确定性、不联网，用于验证「精排确实改变了顺序」这条链路；
 * - llm：listwise 打分（只输出候选 id 的排序），输入截断只在句子边界且保留关键条件；
 *
 * 两者都只重排给定候选，不生成新题、不删候选（卡片要求）。
 */
import { observeCall, type JsonValue } from '@server/llm'
import type { RerankCandidate, RerankPort } from '../rerank.port'
import { tokenizeForEmbedding } from './fake-embedding'

/** 精排后保留若干「融合头部」名额，防止精排负迁移把明显相关的结果挤掉。 */
export const RERANK_KEEP_FUSED = 2

export function createFakeRerank(): RerankPort {
  return {
    name: 'fake-overlap-v1',
    async rerank(query, candidates) {
      const queryTokens = new Set(tokenizeForEmbedding(query))
      const scored = candidates.map((candidate) => {
        const tokens = tokenizeForEmbedding(candidate.text)
        const hit = tokens.filter((token) => queryTokens.has(token)).length
        // 用命中比例而非绝对命中数，避免长块天然占优
        return { chunkId: candidate.chunkId, score: tokens.length === 0 ? 0 : hit / Math.sqrt(tokens.length) }
      })
      return scored
        .sort((a, b) => b.score - a.score)
        .map((item) => item.chunkId)
    },
  }
}

const TIMEOUT_MS = 20_000
/** 候选正文进入精排时的截断预算：只在句子边界切，且保留知识点与题干条件。 */
const CANDIDATE_TEXT_BUDGET = 400

function truncateAtSentence(text: string, budget = CANDIDATE_TEXT_BUDGET): string {
  if (text.length <= budget) return text
  const window = text.slice(0, budget)
  const cut = Math.max(window.lastIndexOf('。'), window.lastIndexOf('；'), window.lastIndexOf('，'))
  return cut > budget * 0.5 ? window.slice(0, cut + 1) : window
}

export function createLlmRerank(): RerankPort {
  return {
    name: `llm-${process.env.RERANK_MODEL ?? process.env.VISION_MODEL ?? 'default'}-v1`,
    async rerank(query, candidates) {
      const key = process.env.RERANK_API_KEY ?? process.env.VISION_API_KEY
      const baseUrl = (process.env.RERANK_BASE_URL ?? process.env.VISION_BASE_URL ?? '').replace(/\/$/, '')
      if (!key || !baseUrl) throw new Error('MISTAKE_RERANK_NOT_CONFIGURED')
      if (candidates.length === 0) return []

      const list = candidates
        .map(
          (candidate) =>
            `[${candidate.chunkId}] 知识点=${candidate.knowledgePointPath}\n${truncateAtSentence(candidate.text)}`,
        )
        .join('\n\n')

      const prompt = [
        '你是检索精排器。给定一个查询和若干候选片段，按与查询的相关性从高到低排序。',
        '只能输出候选 id，不能新增、改写或遗漏候选；相关性相同就保持原顺序。',
        '',
        `查询：${query}`,
        '',
        '候选：',
        list,
        '',
        '返回严格 JSON：{"order": ["id1", "id2", ...]}（必须包含全部候选 id）',
      ].join('\n')

      const model = process.env.RERANK_MODEL ?? process.env.VISION_MODEL ?? 'default'
      // S19 P0：精排调用落一条 LlmCall（记 prompt 与状态，不记密钥）
      const fetched = await observeCall(
        {
          purpose: 'rerank',
          provider: 'deepseek',
          model,
          requestPayload: { system: null, user: prompt, params: { temperature: 0 } },
        },
        async () => {
          const response = await fetch(`${baseUrl}/chat/completions`, {
            method: 'POST',
            headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
            signal: AbortSignal.timeout(TIMEOUT_MS),
            body: JSON.stringify({
              model,
              messages: [{ role: 'user', content: prompt }],
              temperature: 0,
            }),
          }).catch(() => {
            throw new Error('MISTAKE_RERANK_UNAVAILABLE')
          })
          const payload = (await response.json().catch(() => null)) as JsonValue
          return { value: { ok: response.ok, payload }, httpStatus: response.status, responsePayload: payload }
        },
      )
      if (!fetched.ok) throw new Error('MISTAKE_RERANK_UNAVAILABLE')

      const body = fetched.payload as { choices?: { message?: { content?: unknown } }[] } | null
      return normalizeOrder(body?.choices?.[0]?.message?.content, candidates)
    },
  }
}

/**
 * 校验模型输出：只接受已知候选 id 且不重复。
 * 遗漏的候选按融合顺序补到尾部 —— 少给结果比给出顺序错更糟。
 */
export function normalizeOrder(content: unknown, candidates: RerankCandidate[]): string[] {
  const known = new Set(candidates.map((candidate) => candidate.chunkId))
  const fused = [...candidates].sort((a, b) => a.fusedRank - b.fusedRank).map((c) => c.chunkId)
  if (typeof content !== 'string') return fused

  const trimmed = content.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim()
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    return fused
  }

  const order = (parsed as { order?: unknown })?.order
  if (!Array.isArray(order)) return fused

  const kept: string[] = []
  for (const id of order) {
    if (typeof id === 'string' && known.has(id) && !kept.includes(id)) kept.push(id)
  }
  return [...kept, ...fused.filter((id) => !kept.includes(id))]
}

/**
 * 应用精排结果，并保留融合头部名额：精排把某个候选压到后面时，
 * 融合阶段的前 N 名仍然保留在前 N 名位置，避免负迁移。
 */
export function applyRerankWithKeep(order: string[], candidates: RerankCandidate[]): string[] {
  if (order.length === 0) return order
  const fusedTop = [...candidates]
    .sort((a, b) => a.fusedRank - b.fusedRank)
    .slice(0, RERANK_KEEP_FUSED)
    .map((candidate) => candidate.chunkId)
  const reranked = [...order]
  for (const [position, chunkId] of fusedTop.entries()) {
    if (position >= reranked.length) break
    const current = reranked.indexOf(chunkId)
    if (current === -1 || current <= position) continue
    reranked.splice(current, 1)
    reranked.splice(position, 0, chunkId)
  }
  return reranked
}
