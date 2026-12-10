/**
 * 网关凭据校验：缺少内部令牌说明请求绕过了网关，直接拒绝。
 * 抽成共享函数，避免每个控制器各写一份判定而口径不一致。
 */
import type { Request } from 'express'
import { ProblemError } from '@server/http'

export function requireGateway(req: Request): void {
  if (!req.headers.authorization?.startsWith('Bearer ')) {
    throw new ProblemError(401, 'GRADING_UNAUTHENTICATED', '缺少 Bearer 令牌')
  }
  if (req.headers['x-internal-token'] !== (process.env.INTERNAL_TOKEN ?? 'dev-internal-change-me')) {
    throw new ProblemError(401, 'GRADING_INTERNAL_UNAUTHORIZED', '缺少可信网关凭据')
  }
}

export function traceOf(req: Request): string {
  return (req.headers['x-trace-id'] as string | undefined) ?? 'no-trace'
}
