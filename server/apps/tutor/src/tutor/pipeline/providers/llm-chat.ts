/**
 * OpenAI 兼容 chat 调用（D9.1：沿用 S2/S4/S5 同一套凭据与基址）。
 * 只做请求与超时；供应商差异靠 env，不在业务代码里分支。
 */
import { saveObservation, type JsonValue, type LlmCallRecord } from '@server/llm'
import { readChatStream } from './chat-stream'

const DEFAULT_TIMEOUT_MS = 30_000

export interface ChatImage {
  mimeType: string
  base64: string
}

/** 联网工具返回的一条来源（供应商字段名归一化在这里，上层不认 site_name 这类下划线风格）。 */
export interface SearchSource {
  title: string
  url: string
  snippet: string
  siteName: string
}

export interface ChatRequest {
  system?: string
  user: string
  model: string
  purpose?: string
  /** 调用方已知输出无效会退回规则时，记录真实降级而非误报成功。 */
  fallsBack?: (content: string) => boolean
  temperature?: number
  timeoutMs?: number
  /** 题图等图片附件：多模态模型按 OpenAI 兼容的 image_url 内容块读取，文本模型会忽略不了而报错，所以只在看图时传 */
  images?: ChatImage[]
  /** 要求严格 JSON 输出的调用（如通用演示）才开：走供应商的 JSON 模式，提示里须出现 json 一词 */
  jsonMode?: boolean
  /** 输出上限（S23 自由页道定稿）：透传为 OpenAI 兼容的 max_tokens。不传则不发，行为与现在一致。 */
  maxTokens?: number
  /**
   * 声明 DeepSeek 的联网工具（2026-12-07）：模型自己决定搜不搜、搜几次，服务端完成搜索并带引用作答。
   * 正向使用时要同时开 safety_check（网页正文过审才下发），由调用方在 requestCompletion 里一并加上。
   */
  webSearch?: boolean
  /** 联网搜索的结果：来源（标题/链接/摘要/站点名）与模型实际用的查询词。非联网轮不会被调用。 */
  onServerTools?: (info: { queries: string[]; sources: SearchSource[] }) => void
  /** 截断探测（S23 定稿）：读 choices[0].finish_reason，length 即截断；回调在落 S19 observation 前触发，
   * usage 顺带给调用方（自由页道记进产物 checkReport）。不传则行为与现在一致。 */
  onFinish?: (info: { truncated: boolean; finishReason: string | null; usage: { prompt: number; completion: number } | null }) => void
}

export class ChatUnavailableError extends Error {
  constructor(readonly reason: string, readonly httpStatus?: number, readonly providerError?: JsonValue) {
    super(`CHAT_UNAVAILABLE: ${reason}`)
  }
}

/** 与视觉调用共用额外参数（如关闭思考），避免文本对话白等推理；
 * 解惑可单独用 TUTOR_EXTRA_PARAMS 覆盖，不影响判题等视觉调用的参数。 */
function extraParams(): Record<string, unknown> {
  try {
    const raw = process.env.TUTOR_EXTRA_PARAMS?.trim() || process.env.VISION_EXTRA_PARAMS?.trim()
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

/** 错误响应可能回显请求；保存前移除凭据、图片和 data URI。 */
function sanitizeProviderError(value: unknown, secrets: string[]): JsonValue {
  if (value === null || typeof value === 'boolean' || typeof value === 'number') {
    return value
  }
  if (typeof value === 'string') {
    let text = value.replace(/data:[^\s"']*;base64,[A-Za-z0-9+/=]+/g, '[媒体已移除]')
    for (const secret of secrets) {
      if (secret) {
        text = text.split(secret).join('[已移除]')
      }
    }
    return text
  }
  if (Array.isArray(value)) {
    return value.map(item => sanitizeProviderError(item, secrets))
  }
  if (typeof value === 'object') {
    const sanitized: { [key: string]: JsonValue } = {}
    for (const [key, item] of Object.entries(value)) {
      sanitized[key] = /^(authorization|api[-_]?key|(?:client[-_]?)?secret|(?:(?:access|refresh)[-_]?)?token|speech|base64)$/i.test(key)
        ? '[已移除]'
        : sanitizeProviderError(item, secrets)
    }
    return sanitized
  }
  return null
}

async function requestCompletion(request: ChatRequest, stream: boolean): Promise<Response> {
  const key = process.env.VISION_API_KEY
  // 没配凭据就明确报错：静默退回「生成失败」会让线上表现为大量莫名失败。
  if (!key) throw new ChatUnavailableError('NOT_CONFIGURED')

  const baseUrl = (process.env.VISION_BASE_URL ?? 'https://api.deepseek.com').replace(/\/$/, '')
  const messages = [
    ...(request.system ? [{ role: 'system', content: request.system }] : []),
    {
      role: 'user',
      // 纯文本轮保持字符串（多数供应商对文本轮更稳）；带图轮用 OpenAI 兼容的多模态数组
      content: request.images?.length
        ? [
            { type: 'text', text: request.user },
            ...request.images.map((image) => ({
              type: 'image_url',
              image_url: { url: `data:${image.mimeType};base64,${image.base64}` },
            })),
          ]
        : request.user,
    },
  ]

  let response: Response
  try {
    response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      // 带图的请求要额外经过视觉编码，比纯文本慢，给更宽的超时
      signal: AbortSignal.timeout(request.timeoutMs ?? (request.images?.length ? 60_000 : DEFAULT_TIMEOUT_MS)),
      body: JSON.stringify({
        model: request.model,
        messages,
        temperature: request.temperature ?? 0.3,
        ...extraParams(),
        ...(request.webSearch
          ? {
            // 只声明搜索工具；文档明确 tool_choice 不能指定它，是否搜索由模型判断
            tools: [{ type: 'deepseek_web_search' }],
            // 给孩子用：网页正文过审才下发，未通过时该来源带错误、整轮不至于失败
            safety_check: { level: 'high' },
          }
          : {}),
        ...(request.jsonMode ? { response_format: { type: 'json_object' } } : {}),
        ...(request.maxTokens !== undefined ? { max_tokens: request.maxTokens } : {}),
        stream,
        ...(stream ? { stream_options: { include_usage: true } } : {}),
      }),
    })
  } catch (error) {
    throw new ChatUnavailableError(error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError') ? 'TIMEOUT' : 'REQUEST_FAILED')
  }
  if (!response.ok) {
    // 供应商错误可能回显请求，清除本次密钥和图片后才允许持久化。
    let providerError: JsonValue | undefined
    try {
      const raw: unknown = await response.json()
      providerError = sanitizeProviderError(raw, [key, ...(request.images?.map(image => image.base64) ?? [])])
    } catch {
      providerError = undefined
    }
    throw new ChatUnavailableError(`HTTP_${response.status}`, response.status, providerError)
  }
  return response
}

function recordDetails(request: ChatRequest, stream = false): Pick<LlmCallRecord, 'purpose' | 'provider' | 'model' | 'requestPayload' | 'imageRefs'> {
  const images = request.images?.map(image => ({ mimeType: image.mimeType, bytes: Buffer.byteLength(image.base64, 'base64') }))
  return {
    purpose: request.purpose ?? 'unknown', provider: 'openai-compatible', model: request.model,
    requestPayload: {
      system: request.system ?? null, user: request.user, temperature: request.temperature ?? 0.3, stream,
      extraParams: sanitizeProviderError(extraParams(), [process.env.VISION_API_KEY ?? '', ...(request.images?.map(image => image.base64) ?? [])]),
    },
    ...(images?.length ? { imageRefs: images } : {}),
  }
}

async function recordFailure(request: ChatRequest, started: number, error: unknown, partial?: string, stream = false): Promise<void> {
  const safeStreamErrors = ['CHAT_STREAM_PROVIDER_ERROR', 'CHAT_STREAM_INCOMPLETE']
  const reason = error instanceof ChatUnavailableError
    ? error.reason
    : error instanceof Error && safeStreamErrors.includes(error.message) ? error.message : error instanceof Error ? error.name : 'UNKNOWN'
  await saveObservation({
    ...recordDetails(request, stream), status: reason === 'TIMEOUT' ? 'TIMEOUT' : 'ERROR',
    latencyMs: Date.now() - started, httpStatus: error instanceof ChatUnavailableError ? error.httpStatus : undefined,
    errorSummary: reason.slice(0, 500),
    ...(error instanceof ChatUnavailableError && error.providerError
      ? { responsePayload: { providerError: error.providerError, ...(partial ? { partial } : {}) } }
      : partial ? { responsePayload: { partial } } : {}),
  })
}

export async function callChatCompletion(request: ChatRequest): Promise<string> {
  const started = Date.now()
  try {
    const response = await requestCompletion(request, false)
    let body: unknown
    try {
      body = await response.json()
    } catch {
      throw new ChatUnavailableError('BAD_RESPONSE')
    }
    const content = readContent(body)
    if (request.webSearch && request.onServerTools) {
      request.onServerTools(readServerTools(body))
    }
    if (!content) throw new ChatUnavailableError('EMPTY_CONTENT')
    const usage = (body as { usage?: { prompt_tokens?: number; completion_tokens?: number } }).usage
    const originalContent = (body as { choices?: { message?: { content?: unknown } }[] }).choices?.[0]?.message?.content
    if (request.onFinish) {
      const finishReason = (body as { choices?: { finish_reason?: unknown }[] }).choices?.[0]?.finish_reason
      request.onFinish({
        truncated: finishReason === 'length',
        finishReason: typeof finishReason === 'string' ? finishReason : null,
        usage: usage?.prompt_tokens !== undefined || usage?.completion_tokens !== undefined
          ? { prompt: usage.prompt_tokens ?? 0, completion: usage.completion_tokens ?? 0 }
          : null,
      })
    }
    await saveObservation({ ...recordDetails(request), status: request.fallsBack?.(content) ? 'FALLBACK' : 'OK', latencyMs: Date.now() - started,
      httpStatus: response.status, promptTokens: usage?.prompt_tokens, completionTokens: usage?.completion_tokens,
      responsePayload: { content: typeof originalContent === 'string' ? originalContent : content } })
    return content
  } catch (error) {
    await recordFailure(request, started, error)
    throw error
  }
}

/** 直接消费供应商流，不缓冲到完成后才向孩子输出。 */
export async function* streamChatCompletion(request: ChatRequest): AsyncGenerator<string> {
  const started = Date.now()
  let content = ''
  let finished = false
  let usage: { promptTokens?: number; completionTokens?: number } = {}
  try {
    const response = await requestCompletion(request, true)
    if (!response.body) {
      throw new ChatUnavailableError('BAD_RESPONSE')
    }
    for await (const chunk of readChatStream(response.body, value => { usage = value })) {
      content += chunk
      yield chunk
    }
    await saveObservation({ ...recordDetails(request, true), status: 'OK', latencyMs: Date.now() - started,
      httpStatus: response.status, ...usage, responsePayload: { content } })
    finished = true
  } catch (error) {
    finished = true
    await recordFailure(request, started, error, content, true)
    throw error
  } finally {
    if (!finished) {
      await saveObservation({ ...recordDetails(request, true), status: 'ERROR', latencyMs: Date.now() - started,
        errorSummary: 'STREAM_CANCELLED', responsePayload: { content } })
    }
  }
}

/** 只认标准 chat 响应形状；认不出就当失败，不做「尽力猜测」。 */
function readContent(body: unknown): string | null {
  const choices = (body as { choices?: { message?: { content?: unknown } }[] }).choices
  const content = choices?.[0]?.message?.content
  return typeof content === 'string' && content.trim() ? content.trim() : null
}

/**
 * 从 chat 响应里取联网搜索的来源。
 * 结构来自官方文档：`server_tool_calls[].calls[]` 每一步都有 `action.queries` 与 `sources[]`
 * （title / url / snippet / site_name）。这里逐层窄化，不从 content 里猜引用角标。
 */
export function readServerTools(body: unknown): { queries: string[]; sources: SearchSource[] } {
  const calls = asRecord(body)?.choices
  const message = Array.isArray(calls) ? asRecord(asRecord(calls[0])?.message) : null
  const steps = Array.isArray(message?.server_tool_calls) ? message.server_tool_calls : []
  const queries: string[] = []
  const sources: SearchSource[] = []
  for (const step of steps) {
    const callsOfStep = asRecord(step)?.calls
    if (!Array.isArray(callsOfStep)) {
      continue
    }
    for (const call of callsOfStep) {
      const action = asRecord(asRecord(call)?.action)
      if (Array.isArray(action?.queries)) {
        for (const query of action.queries) {
          if (typeof query === 'string' && query.trim() && !queries.includes(query.trim())) {
            queries.push(query.trim())
          }
        }
      }
      const callSources = asRecord(call)?.sources
      if (!Array.isArray(callSources)) {
        continue
      }
      for (const source of callSources) {
        const record = asRecord(source)
        const url = typeof record?.url === 'string' ? record.url.trim() : ''
        // 只收 http(s)：这一列最终要渲染成可点开的链接
        if (!/^https?:\/\//i.test(url) || sources.some((existing) => existing.url === url)) {
          continue
        }
        sources.push({
          title: typeof record?.title === 'string' && record.title.trim() ? record.title.trim() : url,
          url,
          snippet: typeof record?.snippet === 'string' ? record.snippet.trim() : '',
          siteName: typeof record?.site_name === 'string' ? record.site_name.trim() : '',
        })
      }
    }
  }
  return { queries, sources }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}
