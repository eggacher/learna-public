/** 校验内部共享令牌，限制归属查询和冒烟调试入口。 */
import type { Request } from 'express'
import { ProblemError } from '@server/http'

export function requireInternal(req: Request): void {
  const expected = process.env.INTERNAL_TOKEN ?? 'dev-internal-change-me'
  if (req.headers['x-internal-token'] !== expected) {
    throw new ProblemError(401, 'ACCOUNT_INTERNAL_UNAUTHORIZED', '内部令牌无效')
  }
}
