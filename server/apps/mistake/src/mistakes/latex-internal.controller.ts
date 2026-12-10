/**
 * 裸 LaTeX 补定界符的运维入口（仅内部令牌）。
 * 只用于修历史数据；新收录在写入时已统一补齐，不需要调这里。
 */
import { Body, Controller, HttpCode, HttpStatus, Post, Req } from '@nestjs/common'
import type { Request } from 'express'
import { ProblemError } from '@server/http'
import { requireInternal } from './gateway-guard'
import { LatexRepairService, type LatexRepairInput } from './latex-repair.service'

const DEFAULT_LIMIT = 100
const MAX_LIMIT = 500

@Controller('internal/mistakes')
export class LatexInternalController {
  constructor(private readonly repair: LatexRepairService) {}

  @Post('normalize-latex')
  @HttpCode(HttpStatus.OK)
  async normalize(@Body() body: unknown, @Req() req: Request) {
    requireInternal(req)
    return this.repair.run(validateRepairBody(body))
  }
}

/** body 可省：不带参数就扫全库默认一批。字段不合法一律 400，不静默取默认值。 */
export function validateRepairBody(body: unknown): LatexRepairInput {
  const record = (body ?? {}) as Record<string, unknown>
  const rawChildId = record.childId
  if (rawChildId !== undefined && rawChildId !== null && typeof rawChildId !== 'string') {
    throw new ProblemError(400, 'MISTAKE_INVALID_BODY', 'childId 必须是字符串')
  }
  const childId = typeof rawChildId === 'string' && rawChildId.trim() ? rawChildId.trim() : undefined
  const rawLimit = record.limit
  if (rawLimit === undefined || rawLimit === null) {
    return { childId, limit: DEFAULT_LIMIT }
  }
  if (typeof rawLimit !== 'number' || !Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > MAX_LIMIT) {
    throw new ProblemError(400, 'MISTAKE_INVALID_BODY', `limit 必须是 1–${MAX_LIMIT} 的整数`)
  }
  return { childId, limit: rawLimit }
}
