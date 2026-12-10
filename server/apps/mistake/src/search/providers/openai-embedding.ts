/**
 * 真实 embedding 适配器：OpenAI 兼容 /embeddings。
 *
 * 用独立凭据（EMBEDDING_*），不复用视觉/对话模型：
 * 卡片要求「不给 DeepSeek 文本模型默认承担 embedding」，实测选定供应商后再配。
 */
import { observeCall, type JsonValue } from '@server/llm'
import type { EmbeddingPort } from '../embedding.port'

const TIMEOUT_MS = 30_000
// 为什么是 10：百炼 embedding 批量上限 10 条/请求（实测超限 400），OpenAI 端点 10 也远低于上限
const BATCH = 10

export interface OpenAiEmbeddingOptions {
  apiKey?: string
  baseUrl?: string
  model?: string
  dim?: number
}

export function createOpenAiEmbedding(options: OpenAiEmbeddingOptions = {}): EmbeddingPort {
  const apiKey = options.apiKey ?? process.env.EMBEDDING_API_KEY
  const baseUrl = (options.baseUrl ?? process.env.EMBEDDING_BASE_URL ?? '').replace(/\/$/, '')
  const model = options.model ?? process.env.EMBEDDING_MODEL ?? ''
  const dim = Number(options.dim ?? process.env.EMBEDDING_DIM ?? 0)

  return {
    model,
    dim,
    async embed(texts) {
      // 配置不全就明确报错：让索引任务落 FAILED 并暴露原因，不静默产出空向量
      if (!apiKey || !baseUrl || !model || !dim) throw new Error('MISTAKE_EMBEDDING_NOT_CONFIGURED')

      const vectors: number[][] = []
      for (let offset = 0; offset < texts.length; offset += BATCH) {
        const batch = texts.slice(offset, offset + BATCH)
        // S19 P0：每批 embedding 落一条 LlmCall（文本全量、不含向量本体）
        const fetched = await observeCall(
          {
            purpose: 'embed',
            provider: 'openai-compatible',
            model,
            requestPayload: { system: null, user: null, params: { dimensions: dim, batch: batch.length }, texts: batch },
          },
          async () => {
            const response = await fetch(`${baseUrl}/embeddings`, {
              method: 'POST',
              headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
              signal: AbortSignal.timeout(TIMEOUT_MS),
              body: JSON.stringify({ model, input: batch, ...(dim ? { dimensions: dim } : {}) }),
            }).catch(() => {
              throw new Error('MISTAKE_EMBEDDING_UNAVAILABLE')
            })
            const payload = (await response.json().catch(() => null)) as JsonValue
            // HTTP 非 2xx 在这里统一转成业务错误，观测仍记到真实状态码
            if (!response.ok) {
              return { value: { ok: false, payload }, httpStatus: response.status, responsePayload: payload }
            }
            return { value: { ok: true, payload }, httpStatus: response.status, responsePayload: payload }
          },
        )
        if (!fetched.ok) throw new Error('MISTAKE_EMBEDDING_UNAVAILABLE')

        const body = fetched.payload as { data?: { embedding?: unknown; index?: number }[] }
        const items = body.data ?? []
        if (items.length !== batch.length) throw new Error('MISTAKE_EMBEDDING_BAD_RESPONSE')

        for (const item of items.sort((a, b) => (a.index ?? 0) - (b.index ?? 0))) {
          const embedding = item.embedding
          if (!Array.isArray(embedding) || embedding.length !== dim) {
            // 维度与配置不符必须报错：混入不同维度的向量比缺索引更危险
            throw new Error('MISTAKE_EMBEDDING_DIM_MISMATCH')
          }
          vectors.push(embedding as number[])
        }
      }
      return vectors
    },
  }
}
