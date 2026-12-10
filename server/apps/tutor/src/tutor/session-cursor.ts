/**
 * 游标编解码（D5 游标分页）：游标是「上一页最后一条」的定位键，base64url 包装，
 * 客户端不解析也不构造。两条列表都用「时间 + ULID」复合键，时间相同也能稳定翻页。
 */
import type { TutorSessionSummary } from '@learna/contracts'

export interface SessionCursor {
  lastMessageAt: Date
  sessionId: string
}

export function encodeSessionCursor(row: TutorSessionSummary): string {
  return Buffer.from(
    JSON.stringify({ lastMessageAt: row.lastMessageAt, sessionId: row.sessionId }),
    'utf8',
  ).toString('base64url')
}

/** 游标坏了就当没传（从第一页开始）：翻页错乱比报错更糟，但也不该让整个列表打不开。 */
export function decodeSessionCursor(raw: unknown): SessionCursor | null {
  if (typeof raw !== 'string' || !raw) return null
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as {
      lastMessageAt?: string
      sessionId?: string
    }
    if (!parsed.lastMessageAt || !parsed.sessionId) return null
    const lastMessageAt = new Date(parsed.lastMessageAt)
    if (Number.isNaN(lastMessageAt.getTime())) return null
    return { lastMessageAt, sessionId: parsed.sessionId }
  } catch {
    return null
  }
}
