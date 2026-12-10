/**
 * AI 推断错因的内部接口（仅内部令牌）：单题补跑、按题清除、学情用的线索汇总。
 * 清除是终态：之后收录与回填都不会再为这道题排推断任务。
 */
import { Controller, Get, HttpCode, HttpStatus, Param, Post, Query, Req } from '@nestjs/common'
import type { Request } from 'express'
import { ProblemError } from '@server/http'
import { requireInternal } from './gateway-guard'
import { ErrorInferenceAdminService } from './error-inference-admin.service'
import { ErrorInferenceCluesService } from './error-inference-clues.service'
import { ErrorInferenceWorker } from './error-inference-worker.service'

@Controller('internal/mistakes')
export class ErrorInferenceInternalController {
  constructor(
    private readonly admin: ErrorInferenceAdminService,
    private readonly worker: ErrorInferenceWorker,
    private readonly clues: ErrorInferenceCluesService,
  ) {}

  /**
   * 学情用的推断线索汇总：按「大类 → 知识点」两层给出题数、错因类型计数与日期跨度。
   * childId 必填：这是孩子维度的数据，不做全库聚合，免得误用成「全站统计」。
   */
  @Get('error-inference-clues')
  @HttpCode(HttpStatus.OK)
  async cluesOf(
    @Query('childId') childId: string | undefined,
    @Query('days') days: string | undefined,
    @Req() req: Request,
  ) {
    requireInternal(req)
    if (!childId?.trim()) {
      throw new ProblemError(400, 'MISTAKE_INVALID_QUERY', 'childId 不能为空')
    }
    const parsedDays = days === undefined ? undefined : Number(days)
    if (parsedDays !== undefined && (!Number.isInteger(parsedDays) || parsedDays < 1 || parsedDays > 90)) {
      throw new ProblemError(400, 'MISTAKE_INVALID_QUERY', 'days 必须是 1–90 的整数')
    }
    return this.clues.summarize(childId.trim(), parsedDays)
  }

  @Post(':mistakeId/error-inference/clear')
  @HttpCode(HttpStatus.OK)
  clear(@Param('mistakeId') mistakeId: string, @Req() req: Request) {
    requireInternal(req)
    if (!mistakeId?.trim()) {
      throw new ProblemError(400, 'MISTAKE_INVALID_BODY', 'mistakeId 不能为空')
    }
    return this.admin.clear(mistakeId.trim())
  }

  /**
   * 立刻推断一道题。运维用它补跑单题（不必等轮询），测试用它验证写回与「不覆盖批改错因」。
   * 任务不是 PENDING（已清除、已完成或重试耗尽）时 worker 会直接返回，不做任何写入。
   */
  @Post(':mistakeId/error-inference/run')
  @HttpCode(HttpStatus.OK)
  async run(@Param('mistakeId') mistakeId: string, @Req() req: Request) {
    requireInternal(req)
    const id = mistakeId?.trim()
    if (!id) {
      throw new ProblemError(400, 'MISTAKE_INVALID_BODY', 'mistakeId 不能为空')
    }
    await this.worker.process(id)
    const job = await this.admin.jobOf(id)
    return job
  }
}
