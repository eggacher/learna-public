/**
 * 极光 REST 适配器（D9.3）：唯一知道「极光长什么样」的地方。
 *
 * 只做请求与回执翻译：什么时候推、推给哪些设备、失败重试几次都由领域侧决定，
 * 所以这里**不抛异常**（网络错误、超时、errcode 一律翻译成 PushResult.ok=false），
 * 让失败能被记进 outbox 而不是炸掉消费链路。
 */
import type { PushMessage, PushResult, PushTransport } from '../push-transport.port'

const DEFAULT_BASE_URL = 'https://api.jpush.cn'
const TIMEOUT_MS = 10_000

interface JpushCredentials {
  appKey: string
  masterSecret: string
  baseUrl?: string
  apnsProduction?: boolean
}

interface JpushResponse {
  sendno?: unknown
  error?: { code?: unknown }
}

export function createJpushTransport(credentials: JpushCredentials): PushTransport {
  const baseUrl = (credentials.baseUrl ?? DEFAULT_BASE_URL).replace(/\/$/, '')
  // Basic 认证：base64(appKey:masterSecret)。凭据只在这里出现，不进日志。
  const authorization = `Basic ${Buffer.from(`${credentials.appKey}:${credentials.masterSecret}`).toString('base64')}`

  return {
    async send(message: PushMessage): Promise<PushResult> {
      const body = buildPushBody(message, credentials.apnsProduction ?? false)
      let response: Response
      try {
        response = await fetch(`${baseUrl}/v3/push`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        })
      } catch (error) {
        return { ok: false, providerMessageId: null, error: `REQUEST_FAILED: ${describe(error)}` }
      }

      const text = await response.text()
      if (!response.ok) {
        // 极光业务错误也走 4xx/5xx：errcode 比 HTTP 码更能说明是「没设备」还是「凭据错」
        return { ok: false, providerMessageId: null, error: `HTTP_${response.status}${errcodeSuffixOf(text)}` }
      }
      const payload = parseJson(text)
      if (!payload) {
        return { ok: false, providerMessageId: null, error: 'BAD_RESPONSE' }
      }
      const sendno = typeof payload.sendno === 'string' || typeof payload.sendno === 'number' ? String(payload.sendno) : null
      return { ok: true, providerMessageId: sendno, error: null }
    },
  }
}

/**
 * 极光请求体：platform 用 all（一次推账号下全部设备，不按设备平台分别发），
 * extras 必须同时挂在 android/ios 与 message 上——点通知冷启动时 App 从 extras 取路由。
 */
function buildPushBody(message: PushMessage, apnsProduction: boolean): Record<string, unknown> {
  return {
    platform: 'all',
    audience: { registration_id: message.registrationIds },
    notification: {
      alert: message.alert,
      android: { alert: message.alert, extras: message.extras },
      ios: { alert: message.alert, extras: message.extras, sound: 'default' },
    },
    message: { msg_content: message.alert, extras: message.extras },
    options: { apns_production: apnsProduction, time_to_live: 86_400 },
  }
}

function parseJson(text: string): JpushResponse | null {
  try {
    const parsed: unknown = JSON.parse(text)
    if (typeof parsed !== 'object' || parsed === null) return null
    return parsed as JpushResponse
  } catch {
    return null
  }
}

/** 回执正文可能回显推送内容（周报文案含孩子昵称），失败原因只留 HTTP 状态码与数字 errcode。 */
function errcodeSuffixOf(text: string): string {
  const code = parseJson(text)?.error?.code
  return typeof code === 'number' ? `: JPUSH_${code}` : ''
}

function describe(error: unknown): string {
  if (error instanceof Error) {
    // AbortSignal.timeout 抛的是 TimeoutError，单独说清楚，便于和网络不可达区分
    return error.name === 'TimeoutError' ? 'TIMEOUT' : error.message
  }
  return 'UNKNOWN'
}
