/** 模型观测旁路：隔离异步业务上下文，存储失败不改变调用结果。 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { logger } from '@server/log'
import { recordLlm } from '@server/metrics'

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue }

export interface LlmCallRecord {
  purpose: string
  provider: string
  model: string
  requestPayload: { [key: string]: JsonValue }
  responsePayload?: JsonValue
  imageRefs?: JsonValue
  status: 'OK' | 'ERROR' | 'TIMEOUT' | 'FALLBACK'
  latencyMs: number
  httpStatus?: number
  promptTokens?: number
  completionTokens?: number
  errorSummary?: string
  messageId?: string
  sessionId?: string
  traceId?: string
}

export interface LlmCallSink {
  save(record: LlmCallRecord): Promise<void>
}

export interface ObservationContext {
  sink: LlmCallSink
  messageId?: string
  sessionId?: string
  traceId?: string
}

const storage = new AsyncLocalStorage<ObservationContext>()

export function runWithObservation<T>(context: ObservationContext, action: () => T): T {
  return storage.run(context, action)
}

export async function saveObservation(record: LlmCallRecord): Promise<void> {
  recordLlm(record.provider, record.purpose, record.errorSummary === 'STREAM_CANCELLED' ? 'CANCELLED' : record.status)
  const context = storage.getStore()
  if (!context) {
    return
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    // 观测数据库不可用时限时放行；不能让记录无限期拖住孩子的回答。
    await Promise.race([
      context.sink.save({ ...record, messageId: context.messageId, sessionId: context.sessionId, traceId: context.traceId }),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('OBSERVATION_TIMEOUT')), 500)
        timer.unref?.()
      }),
    ])
  } catch {
    // 日志不得包含模型请求或供应商密钥；观测失败不能使孩子的请求失败。
    logger.error('[llm-observation] 保存失败')
  } finally {
    if (timer) {
      clearTimeout(timer)
    }
  }
}

export async function observeCall<T>(
  details: Pick<LlmCallRecord, 'purpose' | 'provider' | 'model' | 'requestPayload' | 'imageRefs'>,
  action: () => Promise<{ value: T; responsePayload?: JsonValue; httpStatus?: number; promptTokens?: number; completionTokens?: number }>,
): Promise<T> {
  const started = Date.now()
  try {
    const result = await action()
    await saveObservation({
      ...details, status: 'OK', latencyMs: Date.now() - started,
      responsePayload: result.responsePayload, httpStatus: result.httpStatus,
      promptTokens: result.promptTokens, completionTokens: result.completionTokens,
    })
    return result.value
  } catch (error) {
    const name = error instanceof Error ? error.name : 'Error'
    await saveObservation({ ...details, status: name === 'TimeoutError' || name === 'AbortError' ? 'TIMEOUT' : 'ERROR', latencyMs: Date.now() - started, errorSummary: name })
    throw error
  }
}
