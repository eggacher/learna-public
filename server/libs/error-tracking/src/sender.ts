/** 有界错误事件发送队列；任何上报或指标故障都不得影响调用方。 */
import { recordErrorTracking } from '@server/metrics'
import { CATEGORIES, createEvent, serializeEvent, validateEnvelope } from './envelope'
import type { ErrorCategory } from './envelope'
import { cronDimensions, httpDimensions, mqDimensions, validateDimensions } from './dimensions'
import { readSenderConfig } from './config'
import type { SenderConfig } from './config'

const QUEUE_LIMIT = 256
const WINDOW_MS = 60_000
const WINDOW_LIMIT = 5
const SEND_TIMEOUT_MS = 5_000

let config: SenderConfig | undefined
let timer: NodeJS.Timeout | undefined
let sending = false
const queue: string[] = []
const windows = new Map<string, { start: number; count: number }>()

function recordOutcome(outcome: Parameters<typeof recordErrorTracking>[0]): void {
  try {
    recordErrorTracking(outcome)
  } catch {
    // 指标也是旁路；不能在故障路径继续抛错。
  }
}

/** 配置不完整或不安全时保持禁用，不抛出启动异常。 */
export function initErrorTracking(service: string): void {
  try {
    const nextConfig = readSenderConfig(service)
    if (!nextConfig) {
      config = undefined
      queue.length = 0
      windows.clear()
      recordOutcome('DISABLED')
      return
    }
    // 重置配置时清空旧待发事件，避免跨环境或跨接收器混发。
    queue.length = 0
    windows.clear()
    config = nextConfig
    if (!timer) {
      timer = setInterval(() => {
        void flushQueue().catch(() => recordOutcome('SEND_FAILED'))
      }, 5_000)
      timer.unref()
    }
  } catch {
    config = undefined
    recordOutcome('DISABLED')
  }
}

/** 调用端只传入固定类别与已经映射的维度，仍须经出口二次校验。 */
function reportCategory(category: ErrorCategory, dimensions: string[]): void {
  try {
    if (!config) {
      recordOutcome('DISABLED')
      return
    }
    if (!(CATEGORIES as readonly string[]).includes(category) || !validateDimensions(category, dimensions)) {
      recordOutcome('INVALID_SOURCE')
      return
    }
    const now = Date.now()
    const fingerprint = JSON.stringify([category, config.service, ...dimensions])
    const previous = windows.get(fingerprint)
    // 高基数请求不能让限流状态无限增长，容量耗尽时直接丢弃。
    if (!previous && windows.size >= 1024) {
      for (const [key, value] of windows) {
        if (now - value.start >= WINDOW_MS) {
          windows.delete(key)
        }
      }
      if (windows.size >= 1024) {
        recordOutcome('RATE_LIMITED')
        return
      }
    }
    const window = !previous || now - previous.start >= WINDOW_MS ? { start: now, count: 0 } : previous
    if (window.count >= WINDOW_LIMIT) {
      recordOutcome('RATE_LIMITED')
      return
    }
    if (queue.length >= QUEUE_LIMIT) {
      recordOutcome('QUEUE_FULL')
      return
    }
    const serialized = serializeEvent(createEvent(config.service, config.environment, category, dimensions))
    if (!validateEnvelope(serialized)) {
      recordOutcome('CHECK_FAILED')
      return
    }
    window.count += 1
    windows.set(fingerprint, window)
    queue.push(serialized)
  } catch {
    recordOutcome('CHECK_FAILED')
  }
}

/** HTTP 调用只提供路由模板候选；未知模板统一归为固定兜底。 */
export function reportHttpError(kind: 'UNEXPECTED' | 'PROBLEM', method: unknown, route: unknown, status: number, problemType?: unknown): void {
  try {
    const dimensions = httpDimensions(method, route, status, kind === 'PROBLEM' ? problemType ?? 'OTHER' : undefined)
    if (dimensions) {
      reportCategory(kind === 'PROBLEM' ? 'HTTP_PROBLEM' : 'HTTP_UNEXPECTED', dimensions)
    }
  } catch {
    recordOutcome('CHECK_FAILED')
  }
}

export function reportMqError(eventType: unknown): void {
  try {
    const dimensions = mqDimensions(eventType)
    if (dimensions) {
      reportCategory('MQ_HANDLER', dimensions)
    } else {
      recordOutcome('INVALID_SOURCE')
    }
  } catch {
    recordOutcome('CHECK_FAILED')
  }
}

export function reportCronError(name: unknown): void {
  try {
    reportCategory('CRON_ERROR', cronDimensions(name))
  } catch {
    recordOutcome('CHECK_FAILED')
  }
}

export function reportProcessError(): void {
  reportCategory('PROCESS_UNCAUGHT', [])
}

/** 主动关闭时最多等待两秒；进程级异常路径不会调用此方法。 */
export async function shutdownErrorTracking(): Promise<void> {
  if (timer) {
    clearInterval(timer)
    timer = undefined
  }
  let deadline: NodeJS.Timeout | undefined
  try {
    await Promise.race([
      flushQueue(),
      new Promise<void>((resolve) => {
        deadline = setTimeout(resolve, 2_000)
        deadline.unref()
      }),
    ])
  } catch {
    recordOutcome('SEND_FAILED')
  } finally {
    if (deadline) {
      clearTimeout(deadline)
    }
    config = undefined
    queue.length = 0
    windows.clear()
  }
}

/** 网络发送前再检查一次完整信封；失败直接丢弃，不做重试。 */
export async function flushQueue(): Promise<void> {
  if (sending || !config) {
    return
  }
  sending = true
  const activeConfig = config
  try {
    while (queue.length > 0 && config === activeConfig) {
      const envelope = queue.shift()
      if (!envelope || !validateEnvelope(envelope)) {
        recordOutcome('CHECK_FAILED')
        continue
      }
      try {
        const response = await fetch(activeConfig.endpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/x-sentry-envelope', 'x-sentry-auth': `Sentry sentry_version=7, sentry_key=${activeConfig.key}` },
          body: envelope,
          signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
          redirect: 'error',
        })
        recordOutcome(response.ok ? 'SENT' : 'SEND_FAILED')
        await response.body?.cancel().catch(() => {})
      } catch {
        recordOutcome('SEND_FAILED')
      }
    }
  } finally {
    sending = false
  }
}
