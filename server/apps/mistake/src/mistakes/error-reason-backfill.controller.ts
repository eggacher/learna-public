/**
 * 错因回填运维接口（仅内部令牌）：存量错题没有 errorReason 时按来源回查批改侧补齐。
 * 按孩子与批量上限分段跑，带游标越过补不了的题；重复执行安全（已补的题自动退出候选集）。
 */
import { Body, Controller, HttpCode, HttpStatus, Post, Req } from '@nestjs/common'
import type { Request } from 'express'
import { requireInternal, traceOf } from './gateway-guard'
import { optionalChildIdOf, recordOf } from './internal-body'
import { ErrorReasonBackfillService, type ErrorReasonBackfillInput } from './error-reason-backfill.service'
import { ProblemError } from '@server/http'

const DEFAULT_LIMIT = 50
const MAX_LIMIT = 200

function validateBackfillBody(body: unknown): ErrorReasonBackfillInput {
  const record = recordOf(body, '请求体必须是对象')
  const limit = record.limit
  // null 与没传同义（与 auth 样板的 validateDeviceLabel 同口径），只有「传了但不合法」才拒绝。
  if (limit !== undefined && limit !== null && !isValidLimit(limit)) {
    throw new ProblemError(400, 'MISTAKE_INVALID_BODY', `limit 必须是 1–${MAX_LIMIT} 的整数`)
  }
  const cursor = record.cursor
  if (cursor !== undefined && cursor !== null && typeof cursor !== 'string') {
    throw new ProblemError(400, 'MISTAKE_INVALID_BODY', 'cursor 必须是上一批返回的字符串')
  }
  return {
    ...optionalChildIdOf(record),
    limit: typeof limit === 'number' ? limit : DEFAULT_LIMIT,
    ...(typeof cursor === 'string' && cursor ? { cursor } : {}),
  }
}

function isValidLimit(limit: unknown): boolean {
  return typeof limit === 'number' && Number.isInteger(limit) && limit >= 1 && limit <= MAX_LIMIT
}

@Controller('internal/mistakes')
export class ErrorReasonBackfillController {
  constructor(private readonly backfillService: ErrorReasonBackfillService) {}

  @Post('error-reason-backfill')
  @HttpCode(HttpStatus.OK)
  run(@Req() req: Request, @Body() body: unknown) {
    requireInternal(req)
    return this.backfillService.run(validateBackfillBody(body), traceOf(req))
  }
}
