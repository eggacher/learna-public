/**
 * 入站凭据校验：通知是**账号级**接口（无 childId），网关透传 JWT，本服务再验一次，
 * 防止绕过网关直连。错误码前缀 NOTIFY_*（D5）。
 */
import type { Request } from 'express'
import { verifyAccessToken } from '@server/auth'
import { ProblemError } from '@server/http'

export function traceOf(req: Request): string {
  return (req.headers['x-trace-id'] as string | undefined) ?? 'no-trace'
}

/** 返回账号 ID（JWT sub）。通知接口没有孩子维度，只认账号。 */
export function requireAccount(req: Request): string {
  const auth = req.headers.authorization
  if (!auth?.startsWith('Bearer ')) {
    throw new ProblemError(401, 'NOTIFY_UNAUTHENTICATED', '缺少 Bearer 令牌')
  }
  try {
    return verifyAccessToken(auth.slice(7), process.env.JWT_SECRET ?? 'dev-secret-change-me').sub
  } catch {
    throw new ProblemError(401, 'NOTIFY_INVALID_TOKEN', '令牌无效')
  }
}
