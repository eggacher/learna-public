/**
 * 学情用的「AI 推断线索」聚合（仅内部令牌，供 insight 服务读）。
 *
 * 只统计拍题来源推断出的错因，按「大类 → 知识点」两层汇总，并给出样本数与日期跨度；
 * 推断有噪声，调用方必须按「线索」展示，不得当成批改结论或写进周报。
 *
 * 口径：
 * - 只算 ACTIVE 且推断有结果（inferredErrorReason 非空）的错题，按收录时间落窗；
 * - 知识点来自正式分类（拍题题已在 S29 后归类），没归类的不猜标签，单独计数；
 * - 错因类型已在适配器里校验为固定大类，这里只做计数，不再改口径。
 */
import { Injectable } from '@nestjs/common'
import type { ErrorInferenceClueCategory, ErrorInferenceClueResponse } from '@learna/contracts'
import { PrismaService } from '../prisma/prisma.module'

/** 默认窗口：与学情页「错题集中在哪」同一口径（14 个上海日历日）。 */
export const DEFAULT_CLUE_WINDOW_DAYS = 14
const SHANGHAI_OFFSET_MS = 8 * 3600000
const DAY_MS = 86400000

@Injectable()
export class ErrorInferenceCluesService {
  constructor(private readonly prisma: PrismaService) {}

  async summarize(childId: string, days = DEFAULT_CLUE_WINDOW_DAYS): Promise<ErrorInferenceClueResponse> {
    const windowDays = Math.min(Math.max(days, 1), 90)
    const generatedAt = new Date()
    // 按上海日历日取窗口起点，避免用滚动小时把边界上的收录挪出窗外。
    const today = new Date(generatedAt.getTime() + SHANGHAI_OFFSET_MS).toISOString().slice(0, 10)
    const start = new Date(new Date(`${today}T00:00:00+08:00`).getTime() - (windowDays - 1) * DAY_MS)

    const rows = await this.prisma.mistakeEntry.findMany({
      where: {
        childId,
        status: 'ACTIVE',
        inferredErrorStatus: 'READY',
        inferredErrorReason: { not: null },
        collectedAt: { gte: start, lte: generatedAt },
      },
      select: {
        knowledgePointId: true,
        inferredErrorType: true,
        collectedAt: true,
        knowledgePoint: { select: { category: true, label: true } },
      },
      orderBy: { collectedAt: 'asc' },
    })

    const categories = new Map<string, Map<string, {
      knowledgePointId: string
      label: string
      count: number
      types: Map<string, number>
      firstCollectedAt: Date
      lastCollectedAt: Date
    }>>()
    let unclassifiedCount = 0
    for (const row of rows) {
      if (!row.knowledgePoint || !row.knowledgePointId) {
        // 没归类的题不猜标签，单独计数，让调用方知道线索里有「未归类」这部分
        unclassifiedCount += 1
        continue
      }
      const category = row.knowledgePoint.category
      if (!categories.has(category)) {
        categories.set(category, new Map())
      }
      const points = categories.get(category)!
      if (!points.has(row.knowledgePointId)) {
        points.set(row.knowledgePointId, {
          knowledgePointId: row.knowledgePointId,
          label: row.knowledgePoint.label,
          count: 0,
          types: new Map(),
          firstCollectedAt: row.collectedAt,
          lastCollectedAt: row.collectedAt,
        })
      }
      const point = points.get(row.knowledgePointId)!
      point.count += 1
      const errorType = row.inferredErrorType ?? '未分类'
      point.types.set(errorType, (point.types.get(errorType) ?? 0) + 1)
      if (row.collectedAt < point.firstCollectedAt) point.firstCollectedAt = row.collectedAt
      if (row.collectedAt > point.lastCollectedAt) point.lastCollectedAt = row.collectedAt
    }

    const categoriesOut: ErrorInferenceClueCategory[] = [...categories.entries()]
      .map(([category, points]) => ({
        category,
        count: [...points.values()].reduce((sum, point) => sum + point.count, 0),
        knowledgePoints: [...points.values()]
          .map((point) => ({
            knowledgePointId: point.knowledgePointId,
            label: point.label,
            count: point.count,
            errorTypes: [...point.types.entries()]
              .map(([errorType, count]) => ({ errorType, count }))
              .sort((left, right) => right.count - left.count),
            firstCollectedAt: point.firstCollectedAt.toISOString(),
            lastCollectedAt: point.lastCollectedAt.toISOString(),
          }))
          .sort((left, right) => right.count - left.count || left.label.localeCompare(right.label, 'zh-Hans-CN')),
      }))
      .sort((left, right) => right.count - left.count || left.category.localeCompare(right.category, 'zh-Hans-CN'))

    return {
      windowDays,
      generatedAt: generatedAt.toISOString(),
      totalCount: rows.length,
      unclassifiedCount,
      categories: categoriesOut,
    }
  }
}
