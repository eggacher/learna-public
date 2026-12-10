/**
 * 入站凭据校验：孩子数据接口只接受经网关归属校验后注入的内部令牌，
 * 防止绕过网关直连；内部端点另用 x-internal-token 与业务接口区分。
 */
import type { Request } from 'express'
import { ProblemError } from '@server/http'
import { verifyAccessToken } from '@server/auth'

function internalToken(): string {
  return process.env.INTERNAL_TOKEN ?? 'dev-internal-change-me'
}

export function traceOf(req: Request): string {
  return (req.headers['x-trace-id'] as string | undefined) ?? 'no-trace'
}

export function requireGateway(req: Request): string {
  const auth = req.headers.authorization
  if (!auth?.startsWith('Bearer ')) {
    throw new ProblemError(401, 'MATERIAL_UNAUTHENTICATED', '缺少 Bearer 令牌')
  }
  let parentId: string
  try {
    parentId = verifyAccessToken(auth.slice(7), process.env.JWT_SECRET ?? 'dev-secret-change-me').sub
  } catch {
    throw new ProblemError(401, 'MATERIAL_INVALID_TOKEN', '令牌无效')
  }
  if (req.headers['x-internal-token'] !== internalToken()) {
    throw new ProblemError(401, 'MATERIAL_INTERNAL_UNAUTHORIZED', '缺少可信网关凭据')
  }
  return parentId
}

/** 跨服务只读查询用的内部令牌；不带 JWT。 */
export function requireInternal(req: Request): void {
  if (req.headers['x-internal-token'] !== internalToken()) {
    throw new ProblemError(401, 'MATERIAL_INTERNAL_UNAUTHORIZED', '内部令牌无效')
  }
}
