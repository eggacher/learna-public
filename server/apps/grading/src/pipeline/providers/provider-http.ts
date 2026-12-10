/** 供应商 JSON 请求：同一期限覆盖响应头与完整正文，日志不含 URL、密钥或图片。 */
import { randomUUID } from 'node:crypto'
import { saveObservation, type JsonValue } from '@server/llm'
import { logger } from '@server/log'
import { performance } from 'node:perf_hooks'
import { GradingProviderError } from '../ports'
import { providerContext } from '../provider-context'

interface ProviderResponse {
  ok: boolean
  status: number
  body: unknown
}

/** 观测摘要：请求体里的模型、文本与图片只留描述，base64 与密钥绝不入库（拍板 #2）。 */
function summarizeRequest(init: RequestInit): {
  model: string
  payload: { [key: string]: JsonValue }
  imageRefs: JsonValue[]
} {
  const raw = typeof init.body === 'string' ? init.body : ''
  let parsed: unknown = null
  try {
    parsed = JSON.parse(raw)
  } catch {
    parsed = null
  }
  const record = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {}
  const messages = Array.isArray(record.messages) ? record.messages : []
  const imageRefs: JsonValue[] = []
  const textParts: JsonValue[] = []
  for (const message of messages) {
    if (!message || typeof message !== 'object') continue
    const entry = message as { role?: unknown; content?: unknown }
    if (typeof entry.content === 'string') {
      textParts.push({ role: String(entry.role ?? 'user'), text: entry.content.slice(0, 8_000) })
      continue
    }
    if (!Array.isArray(entry.content)) continue
    const texts: string[] = []
    for (const part of entry.content) {
      if (!part || typeof part !== 'object') continue
      const piece = part as { type?: unknown; text?: unknown; image_url?: { url?: unknown } }
      if (piece.type === 'text' && typeof piece.text === 'string') {
        texts.push(piece.text)
        continue
      }
      const url = piece.image_url?.url
      if (typeof url === 'string' && url.startsWith('data:')) {
        const mimeType = url.slice(5, url.indexOf(';')) || 'image/jpeg'
        const base64 = url.slice(url.indexOf(',') + 1)
        const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0
        imageRefs.push({ mimeType, bytes: Math.floor(base64.length / 4) * 3 - padding })
        texts.push('[图片]')
        continue
      }
      texts.push(`[${String(piece.type ?? 'part')}]`)
    }
    textParts.push({ role: String(entry.role ?? 'user'), text: texts.join('\n').slice(0, 8_000) })
  }
  return {
    model: typeof record.model === 'string' ? record.model : 'unknown',
    payload: {
      messages: textParts,
      params: {
        temperature: typeof record.temperature === 'number' ? record.temperature : null,
        responseFormat: typeof record.response_format === 'object' ? 'json_object' : null,
      },
    },
    imageRefs,
  }
}

export async function fetchProviderJson(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  provider: string,
): Promise<ProviderResponse> {
  const controller = new AbortController()
  const context = providerContext.getStore()
  const signals = [controller.signal, context?.signal, init.signal].filter(
    (signal): signal is AbortSignal => signal != null,
  )
  const signal = AbortSignal.any(signals)
  const startedAt = performance.now()
  const requestId = randomUUID()
  let phase = 'HEADERS'
  const log = (event: string, extra: Record<string, unknown> = {}) => {
    logger.info('[grading-provider]', JSON.stringify({
      event, requestId, reportId: context?.reportId, attemptNo: context?.attemptNo,
      stage: context?.stage, batchIndex: context?.batchIndex, frameCount: context?.frameCount,
      retryAttempt: context?.retryAttempt, provider, phase, elapsedMs: Math.round(performance.now() - startedAt), ...extra,
    }))
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  log('start')
  const summary = summarizeRequest(init)
  const observe = async (status: 'OK' | 'ERROR' | 'TIMEOUT', httpStatus: number | undefined, extra: {
    promptTokens?: number
    completionTokens?: number
    errorSummary?: string
    responsePayload?: JsonValue
  } = {}) => {
    await saveObservation({
      purpose: `grading-${provider}`,
      provider,
      model: summary.model,
      requestPayload: summary.payload,
      imageRefs: summary.imageRefs.length > 0 ? summary.imageRefs : undefined,
      status,
      latencyMs: Math.round(performance.now() - startedAt),
      httpStatus,
      ...extra,
    })
  }
  try {
    signal.throwIfAborted()
    const response = await fetch(url, { ...init, signal })
    phase = 'BODY'
    log('headers', { status: response.status })
    const text = await response.text()
    phase = 'PARSE'
    signal.throwIfAborted()
    let body: unknown
    try {
      body = JSON.parse(text)
    } catch {
      // HTTP 故障仍按状态分类，不让 HTML 错误页变成「模型输出格式错误」。
      if (!response.ok) {
        body = null
      } else {
        throw new GradingProviderError('BAD_RESPONSE', provider, '响应正文不是有效 JSON')
      }
    }
    log('complete', { status: response.status, bodyBytes: Buffer.byteLength(text) })
    const usage = (body && typeof body === 'object' ? (body as { usage?: { prompt_tokens?: unknown; completion_tokens?: unknown } }).usage : undefined)
    await observe(
      response.ok ? 'OK' : 'ERROR',
      response.status,
      response.ok
        ? {
            promptTokens: typeof usage?.prompt_tokens === 'number' ? usage.prompt_tokens : undefined,
            completionTokens: typeof usage?.completion_tokens === 'number' ? usage.completion_tokens : undefined,
            // 只留前 1000 字符：批改回复是 JSON，够看清是哪类错误
            responsePayload: typeof text === 'string' ? { preview: text.slice(0, 1_000) } : undefined,
          }
        : { errorSummary: `HTTP_${response.status}`, responsePayload: { preview: text.slice(0, 1_000) } },
    )
    return { ok: response.ok, status: response.status, body }
  } catch (error) {
    const kind = signal.aborted ? 'TIMEOUT'
      : error instanceof GradingProviderError ? error.kind : 'UNAVAILABLE'
    log('failed', { kind })
    await observe(kind === 'TIMEOUT' ? 'TIMEOUT' : 'ERROR', undefined, { errorSummary: `${kind}:${phase}` })
    // 不传播底层错误原文：OAuth URL 带凭据，fetch 错误也可能包含请求地址。
    throw new GradingProviderError(kind, provider,
      kind === 'TIMEOUT' ? `${timeoutMs}ms 请求期限已到或阶段已取消（${phase}）` : `请求失败（${phase}）`)
  } finally {
    clearTimeout(timer)
  }
}
