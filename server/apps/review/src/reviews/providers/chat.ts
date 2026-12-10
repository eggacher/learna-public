/**
 * 模型调用的小工具：OpenAI 兼容 chat 接口，与 S2/S4/S5 共用一套凭据与基址。
 * 配错或不可用一律抛固定错误码，调用方据此退避重试，不把供应商原文带给客户端。
 */
import { observeCall, type JsonValue } from '@server/llm'

const TIMEOUT_MS = 40_000

export const MODEL_UNAVAILABLE = 'REVIEW_MODEL_UNAVAILABLE'
export const MODEL_NOT_CONFIGURED = 'REVIEW_MODEL_NOT_CONFIGURED'

export function modelConfig(mode: 'text' | 'vision' = 'text'): { baseUrl: string; apiKey: string | undefined; model: string } {
  if (mode === 'vision') {
    return {
      baseUrl: (process.env.VISION_BASE_URL ?? 'https://api.deepseek.com').replace(/\/$/, ''),
      apiKey: process.env.VISION_API_KEY,
      model: process.env.VISION_MODEL ?? 'deepseek-flash',
    }
  }
  return {
    baseUrl: (process.env.REVIEW_BASE_URL ?? process.env.VISION_BASE_URL ?? 'https://api.deepseek.com').replace(/\/$/, ''),
    apiKey: process.env.REVIEW_API_KEY ?? process.env.VISION_API_KEY,
    model: process.env.REVIEW_MODEL ?? process.env.VISION_MODEL ?? 'deepseek-chat',
  }
}

/** 与视觉调用共用的额外参数（如关闭思考），避免文本生成白等推理时间。 */
function extraParams(): Record<string, unknown> {
  try {
    const raw = process.env.VISION_EXTRA_PARAMS?.trim()
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {}
  } catch {
    // 配错不应拖着出题一起掉：退化为默认请求。
    return {}
  }
}

export type ChatContent = string | { type: 'text'; text: string }[] | Array<Record<string, unknown>>

/** 观测用：把消息里的 base64 图片换成长度摘要，基准文本按原样存（拍板 #2）。 */
function summarizeForLog(messages: Array<{ role: string; content: ChatContent }>): {
  payload: { [key: string]: JsonValue }
  imageRefs: JsonValue[]
} {
  const imageRefs: JsonValue[] = []
  const flattened = messages.map((message) => {
    if (typeof message.content === 'string') {
      return { role: message.role, text: message.content }
    }
    const parts = message.content as Array<Record<string, unknown>>
    const texts: string[] = []
    for (const part of parts) {
      if (part.type === 'text' && typeof part.text === 'string') {
        texts.push(part.text)
        continue
      }
      const imageUrl = (part.image_url as { url?: unknown } | undefined)?.url
      if (typeof imageUrl === 'string' && imageUrl.startsWith('data:')) {
        const mimeType = imageUrl.slice(5, imageUrl.indexOf(';')) || 'image/jpeg'
        // 只按 base64 长度反算字节数（含 '=' 补位的精确算法），图片本体绝不入库
        const base64 = imageUrl.slice(imageUrl.indexOf(',') + 1)
        const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0
        const bytes = Math.floor(base64.length / 4) * 3 - padding
        imageRefs.push({ mimeType, bytes })
        texts.push('[图片]')
        continue
      }
      texts.push(`[${String(part.type ?? 'part')}]`)
    }
    return { role: message.role, text: texts.join('\n') }
  })
  return { payload: { messages: flattened }, imageRefs }
}

/** 发一次对话补全，返回模型输出的原始文本；空内容视为不可用而不是空题。 */
export async function chatCompletion(
  messages: Array<{ role: string; content: ChatContent }>,
  purpose: string,
): Promise<string> {
  // 文本出题可单独配置供应商，但带图请求必须走视觉模型端点。
  const { baseUrl, apiKey, model } = modelConfig(purpose === 'generate-diagram' ? 'vision' : 'text')
  if (!apiKey) throw new Error(MODEL_NOT_CONFIGURED)

  const { payload, imageRefs } = summarizeForLog(messages)
  const observed = await observeCall(
    {
      purpose,
      provider: 'deepseek',
      model,
      requestPayload: { ...payload, params: { temperature: 0.2 } },
      imageRefs: imageRefs.length > 0 ? imageRefs : undefined,
    },
    async () => {
      const response = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
        body: JSON.stringify({ model, messages, temperature: 0.2, ...extraParams() }),
      }).catch(() => {
        throw new Error(MODEL_UNAVAILABLE)
      })
      const body = (await response.json().catch(() => null)) as JsonValue
      if (!response.ok) {
        // 非 2xx 也记下状态码与正文，调用方照旧按不可用处理
        return { value: { ok: false, content: null }, httpStatus: response.status, responsePayload: body }
      }
      const content = (body as { choices?: { message?: { content?: unknown } }[] } | null)?.choices?.[0]?.message?.content
      return {
        value: { ok: true, content: typeof content === 'string' ? content : null },
        httpStatus: response.status,
        responsePayload: body,
      }
    },
  )

  if (!observed.ok || typeof observed.content !== 'string' || !observed.content.trim()) {
    throw new Error(MODEL_UNAVAILABLE)
  }
  return observed.content
}

/** 模型常把 JSON 包在 ```json 围栏里；剥掉围栏再解析，解析失败由调用方决定语义。 */
export function parseJsonContent(content: string): unknown {
  const trimmed = content.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim()
  try {
    return JSON.parse(trimmed)
  } catch {
    return null
  }
}
