/**
 * 写幂等（D5）：`Idempotency-Key` + 请求摘要。
 * 同 key 同参返回原结果（重试不重复建）；同 key 异参 409，不猜客户端想干什么。
 */
import { createHash } from 'node:crypto'
import { ProblemError } from '@server/http'

const MAX_KEY_LENGTH = 128

/** 空串视同没带：缺省时不做幂等，每次都是新写入。 */
export function normalizeIdempotencyKey(raw: string | undefined): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (trimmed.length > MAX_KEY_LENGTH) {
    throw new ProblemError(400, 'TUTOR_IDEMPOTENCY_KEY_INVALID', '幂等键过长')
  }
  return trimmed
}

/** 请求摘要只含参与写入的字段，顺序固定，避免同参不同键序被判成冲突。 */
export function hashRequest(fields: Record<string, unknown>): string {
  const normalized = Object.keys(fields)
    .sort()
    .map((key) => `${key}=${String(fields[key] ?? '')}`)
    .join('&')
  return createHash('sha256').update(normalized).digest('hex')
}

/** 同 key 异参：明确告诉客户端「这个键已经用过了」，不静默覆盖。 */
export function assertSameRequest(storedHash: string | null, requestHash: string): void {
  if (storedHash && storedHash !== requestHash) {
    throw new ProblemError(409, 'TUTOR_IDEMPOTENCY_CONFLICT', '同一幂等键携带了不同内容')
  }
}
