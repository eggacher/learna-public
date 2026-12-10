/**
 * refresh 令牌（D4）：不透明随机串，库里只存 sha256——库泄露不等于令牌泄露。
 * 轮换制：每次 refresh 吊销旧串、发新串，重放旧串立即 401。
 */
import { createHash, randomBytes } from 'node:crypto'

export interface IssuedRefreshToken {
  /** 明文，只出现在响应里 */
  token: string
  /** sha256 hex，落库用 */
  tokenHash: string
}

export function generateRefreshToken(): IssuedRefreshToken {
  const token = randomBytes(32).toString('base64url')
  return { token, tokenHash: hashToken(token) }
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

export const REFRESH_TOKEN_TTL_DAYS = Number(process.env.REFRESH_TOKEN_TTL_DAYS ?? 30)
