/**
 * 周报只读查询：已生成的周报是快照，直接回放落库内容，不重新计算
 * （否则「上周写下的结论」会随后续数据变化而漂移，那就不叫周报了）。
 */
import { Injectable } from '@nestjs/common'
import type { ListWeeklyReportsResponse, WeeklyReportView } from '@learna/contracts'
import { ProblemError } from '@server/http'
import { PrismaService } from '../prisma/prisma.module'
import type { WeeklyReportSnapshot } from './weekly-report.service'
import { dayOf, weekRangeOf } from './week'

const DEFAULT_LIMIT = 10
const MAX_LIMIT = 50

@Injectable()
export class WeeklyReportQueryService {
  constructor(private readonly prisma: PrismaService) {}

  /** 最近一份已发布周报；还没有就 404「未就绪」（前端转空态，不是错误） */
  async latest(childId: string): Promise<WeeklyReportView> {
    const row = await this.prisma.weeklyReport.findFirst({
      where: { childId, status: 'PUBLISHED' },
      orderBy: { weekStart: 'desc' },
    })
    if (!row) {
      throw new ProblemError(404, 'INSIGHT_REPORT_NOT_READY', '周报还没生成')
    }
    return toView(row)
  }

  /**
   * 历史周报（新到旧）。游标是上一页最后一份的 weekStart：
   * 周报按周唯一且有序，比不透明 id 更好排障。
   */
  async list(childId: string, cursor?: string, limit?: string): Promise<ListWeeklyReportsResponse> {
    const take = parseLimit(limit)
    const rows = await this.prisma.weeklyReport.findMany({
      where: {
        childId,
        status: 'PUBLISHED',
        ...(cursor ? { weekStart: { lt: new Date(`${cursor}T00:00:00Z`) } } : {}),
      },
      orderBy: { weekStart: 'desc' },
      take: take + 1,
    })
    const page = rows.slice(0, take)
    return {
      items: page.map((row) => toView(row)),
      nextCursor: rows.length > take ? dayOf(page[page.length - 1]!.weekStart) : null,
    }
  }
}

function parseLimit(raw: string | undefined): number {
  if (!raw) return DEFAULT_LIMIT
  const parsed = Number(raw)
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new ProblemError(400, 'INSIGHT_REPORT_LIMIT_INVALID', 'limit 必须是正整数')
  }
  return Math.min(parsed, MAX_LIMIT)
}

/** 落库的列 + 快照 → 对外形状；周范围由 weekStart 现算，避免两处不一致 */
function toView(row: {
  reportId: string
  childId: string
  weekStart: Date
  generatedAt: Date | null
  snapshot: unknown
}): WeeklyReportView {
  const snapshot = row.snapshot as WeeklyReportSnapshot
  const weekStart = dayOf(row.weekStart)
  return {
    reportId: row.reportId,
    childId: row.childId,
    weekRange: weekRangeOf(weekStart),
    ...snapshot,
    generatedAt: (row.generatedAt ?? row.weekStart).toISOString(),
  }
}
