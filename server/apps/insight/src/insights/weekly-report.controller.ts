/**
 * 周报 HTTP 入口：App 侧只读（最新一份 + 历史列表），补生成走内部端点。
 * 返回码按 D5：GET 显式 200，POST 内部补生成也显式 200（不是建资源，是重跑任务）。
 */
import { Controller, Get, HttpCode, Param, Post, Query, Req } from '@nestjs/common'
import type { Request } from 'express'
import { ProblemError } from '@server/http'
import { requireGateway, requireInternal } from './gateway-guard'
import { WeeklyReportQueryService } from './weekly-report-query.service'
import { WeeklyReportService } from './weekly-report.service'

@Controller('children/:childId')
export class WeeklyReportController {
  constructor(private readonly reports: WeeklyReportQueryService) {}

  /** 最近一份已发布周报：还没有就 404 INSIGHT_REPORT_NOT_READY，前端转空态。 */
  @HttpCode(200)
  @Get('weekly-reports/latest')
  latest(@Param('childId') childId: string, @Req() req: Request) {
    requireGateway(req)
    return this.reports.latest(childId)
  }

  /** 历史周报（新到旧，游标分页）。 */
  @HttpCode(200)
  @Get('weekly-reports')
  list(
    @Param('childId') childId: string,
    @Query('cursor') cursor: string | undefined,
    @Query('limit') limit: string | undefined,
    @Req() req: Request,
  ) {
    requireGateway(req)
    return this.reports.list(childId, cursor, limit)
  }
}

/** 内部端点：补生成/重算（拍板 #2）。childId 可选——排障时只补一个孩子。 */
@Controller('internal/weekly-reports')
export class WeeklyReportInternalController {
  constructor(private readonly reports: WeeklyReportService) {}

  @HttpCode(200)
  @Post(':weekStart/regenerate')
  regenerate(
    @Param('weekStart') weekStart: string,
    @Query('childId') childId: string | undefined,
    @Req() req: Request,
  ) {
    requireInternal(req)
    return this.reports.regenerate(parseWeekStart(weekStart), childId)
  }
}

/** 只接受周一：与 task 侧同一口径，避免补生成时算出一个跨半周的窗口。 */
function parseWeekStart(raw: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    throw new ProblemError(400, 'INSIGHT_WEEK_INVALID', 'weekStart 必须是 YYYY-MM-DD')
  }
  const date = new Date(`${raw}T00:00:00Z`)
  if (Number.isNaN(date.getTime()) || date.getUTCDay() !== 1) {
    throw new ProblemError(400, 'INSIGHT_WEEK_INVALID', 'weekStart 必须是周一')
  }
  return raw
}
