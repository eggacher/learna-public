/** 构造并校验仅含受控字段的错误追踪信封；不接收原始异常或业务上下文。 */
import { randomBytes } from 'node:crypto'
import { validateDimensions } from './dimensions'

export const SERVICES = ['gateway', 'account', 'task', 'grading', 'mistake', 'review', 'insight', 'tutor', 'notify', 'material'] as const
export const CATEGORIES = ['HTTP_UNEXPECTED', 'HTTP_PROBLEM', 'MQ_HANDLER', 'CRON_ERROR', 'PROCESS_UNCAUGHT'] as const
// 仅标识此发送器版本，不冒充业务服务构建版本，也不读取任意部署字符串。
export const TRACKING_RELEASE = 'error-tracking@0.1.1' as const
export type ServiceName = typeof SERVICES[number]
export type ErrorCategory = typeof CATEGORIES[number]
export type Environment = 'dev' | 'gate' | 'prod'

export interface SafeEvent {
  event_id: string
  timestamp: string
  platform: 'node'
  level: 'error'
  logger: 'learna.error-tracking'
  server_name: ServiceName
  environment: Environment
  release: typeof TRACKING_RELEASE
  fingerprint: [ErrorCategory, ServiceName, ...string[]]
  message: ErrorCategory
}

/** 构造器不接收异常；最终出口仍会重新校验分组维度。 */
export function createEvent(service: ServiceName, environment: Environment, category: ErrorCategory, dimensions: string[] = []): SafeEvent {
  return {
    event_id: randomBytes(16).toString('hex'),
    timestamp: new Date().toISOString(),
    platform: 'node',
    level: 'error',
    logger: 'learna.error-tracking',
    server_name: service,
    environment,
    release: TRACKING_RELEASE,
    // 服务名来自固定枚举，避免不同服务的同类故障在同一项目中合组。
    fingerprint: [category, service, ...dimensions],
    message: category,
  }
}

function hasExactKeys(value: Record<string, unknown>, keys: string[]): boolean {
  const actual = Object.keys(value).sort()
  return actual.length === keys.length && actual.every((key, index) => key === keys[index])
}

/** 在最后发送前重新检查序列化结果，未知字段和畸形信封均拒绝。 */
export function validateEnvelope(serialized: string): boolean {
  try {
    if (Buffer.byteLength(serialized) > 4096) {
      return false
    }
    const lines = serialized.split('\n')
    if (lines.length !== 3) {
      return false
    }
    const header: unknown = JSON.parse(lines[0])
    const item: unknown = JSON.parse(lines[1])
    const event: unknown = JSON.parse(lines[2])
    if (!header || typeof header !== 'object' || Array.isArray(header) ||
        !item || typeof item !== 'object' || Array.isArray(item) ||
        !event || typeof event !== 'object' || Array.isArray(event)) {
      return false
    }
    const envelopeHeader = header as Record<string, unknown>
    const itemHeader = item as Record<string, unknown>
    const eventBody = event as Record<string, unknown>
    const keys = ['environment', 'event_id', 'fingerprint', 'level', 'logger', 'message', 'platform', 'release', 'server_name', 'timestamp']
    if (!hasExactKeys(envelopeHeader, ['event_id']) || !hasExactKeys(itemHeader, ['type']) || !hasExactKeys(eventBody, keys)) {
      return false
    }
    // 拒绝重复键等可被 JSON 解析器静默覆盖的原始内容，避免敏感值藏在已解析对象之外。
    const canonical = `${JSON.stringify(envelopeHeader)}\n${JSON.stringify(itemHeader)}\n${JSON.stringify(eventBody)}`
    if (serialized !== canonical) {
      return false
    }
    const category = eventBody.message
    const timestamp = eventBody.timestamp
    return typeof eventBody.event_id === 'string' && /^[0-9a-f]{32}$/.test(eventBody.event_id) &&
      envelopeHeader.event_id === eventBody.event_id && itemHeader.type === 'event' &&
      typeof timestamp === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(timestamp) &&
      Number.isFinite(Date.parse(timestamp)) && eventBody.platform === 'node' && eventBody.level === 'error' &&
      eventBody.logger === 'learna.error-tracking' && eventBody.release === TRACKING_RELEASE && typeof eventBody.server_name === 'string' &&
      (SERVICES as readonly string[]).includes(eventBody.server_name) &&
      typeof eventBody.environment === 'string' && ['dev', 'gate', 'prod'].includes(eventBody.environment) &&
      typeof category === 'string' && (CATEGORIES as readonly string[]).includes(category) &&
      Array.isArray(eventBody.fingerprint) && eventBody.fingerprint[0] === category &&
      eventBody.fingerprint[1] === eventBody.server_name &&
      validateDimensions(category as ErrorCategory, eventBody.fingerprint.slice(2))
  } catch {
    return false
  }
}

export function serializeEvent(event: SafeEvent): string {
  return `${JSON.stringify({ event_id: event.event_id })}\n${JSON.stringify({ type: 'event' })}\n${JSON.stringify(event)}`
}
