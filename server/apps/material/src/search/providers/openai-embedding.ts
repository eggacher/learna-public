/**
 * 真实 embedding 适配器：OpenAI 兼容 /embeddings（EMBEDDING_* 独立凭据，
 * 不复用视觉/对话模型）。配置不全明确报错：索引落 FAILED 并暴露原因，不静默产出空向量。
 */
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
      if (!apiKey || !baseUrl || !model || !dim) throw new Error('MATERIAL_EMBEDDING_NOT_CONFIGURED')

      const vectors: number[][] = []
      for (let offset = 0; offset < texts.length; offset += BATCH) {
        const batch = texts.slice(offset, offset + BATCH)
        let response: Response
        try {
          response = await fetch(`${baseUrl}/embeddings`, {
            method: 'POST',
            headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
            signal: AbortSignal.timeout(TIMEOUT_MS),
            body: JSON.stringify({ model, input: batch, ...(dim ? { dimensions: dim } : {}) }),
          })
        } catch {
          throw new Error('MATERIAL_EMBEDDING_UNAVAILABLE')
        }
        if (!response.ok) throw new Error('MATERIAL_EMBEDDING_UNAVAILABLE')

        const body = (await response.json().catch(() => null)) as { data?: { embedding?: unknown }[] } | null
        const items = body?.data ?? []
        if (items.length !== batch.length) throw new Error('MATERIAL_EMBEDDING_BAD_RESPONSE')
        for (const item of items) {
          const vector = item.embedding
          if (!Array.isArray(vector) || vector.length !== dim) throw new Error('MATERIAL_EMBEDDING_BAD_RESPONSE')
          vectors.push(vector.map((value) => Number(value)))
        }
      }
      return vectors
    },
  }
}
