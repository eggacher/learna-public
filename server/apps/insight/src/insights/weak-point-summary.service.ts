/** 汇总近期在册错题分布，不把错题集中描述成考试能力。 */
import { Injectable } from '@nestjs/common'
import type { WeakPointSummaryItem, WeakPointSummaryResponse } from '@learna/contracts'
import { PrismaService } from '../prisma/prisma.module'
import { Prisma } from '../generated/client'

const DAY_MS = 86400000
const SHANGHAI_OFFSET_MS = 8 * 3600000

@Injectable()
export class WeakPointSummaryService {
  constructor(private readonly prisma: PrismaService) {}

  async summarize(childId: string): Promise<WeakPointSummaryResponse> {
    const now = new Date()
    // 窗口包含今天，共 14 个上海日历日，而非滚动 336 小时。
    const today = new Date(now.getTime() + SHANGHAI_OFFSET_MS).toISOString().slice(0, 10)
    const start = new Date(new Date(`${today}T00:00:00+08:00`).getTime() - 13 * DAY_MS)
    const recentStart = new Date(new Date(`${today}T00:00:00+08:00`).getTime() - 6 * DAY_MS)
    // 同一份摘要的总数、分组和名称必须读同一快照，避免并发收录时互相对不上。
    const [groups, recentGroups, totalCount, mastery] = await this.prisma.$transaction(
      async (transaction) => Promise.all([
        transaction.mistakeRecord.groupBy({
          by: ['knowledgePointId'],
          where: { childId, removedAt: null, collectedAt: { gte: start, lte: now } },
          _count: { _all: true },
        }),
        transaction.mistakeRecord.groupBy({
          by: ['knowledgePointId'],
          where: { childId, removedAt: null, collectedAt: { gte: recentStart, lte: now } },
          _count: { _all: true },
        }),
        transaction.mistakeRecord.count({ where: { childId, removedAt: null, collectedAt: { gte: start, lte: now } } }),
        transaction.knowledgePointMastery.findMany({ where: { childId } }),
      ]),
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    )
    const byId = new Map(mastery.map((row) => [row.knowledgePointId, row]))
    const recentCounts = new Map(recentGroups.map((group) => [group.knowledgePointId, group._count._all]))
    const items: WeakPointSummaryItem[] = []
    let unclassifiedCount = 0
    for (const group of groups) {
      const row = group.knowledgePointId ? byId.get(group.knowledgePointId) : undefined
      if (!row) {
        // 没有知识点名称时不猜标签，也不把未知归到某个知识点。
        unclassifiedCount += group._count._all
        continue
      }
      items.push({
        knowledgePointId: row.knowledgePointId,
        label: row.label,
        count: group._count._all,
        lastSevenDaysCount: recentCounts.get(group.knowledgePointId) ?? 0,
        sampleCount: row.sampleCount,
        ...(row.recentAccuracy === null ? {} : { recentAccuracy: row.recentAccuracy }),
      })
    }
    items.sort((left, right) => right.count - left.count || left.label.localeCompare(right.label, 'zh-Hans-CN'))
    const details = items.slice(0, 3).map((item) => `${item.label} ${item.count} 道（近 7 天 ${item.lastSevenDaysCount} 道）`).join('、')
    const summary = totalCount === 0
      ? '最近 14 天还没有收录错题，暂时没有可分析的线索。'
      : `最近 14 天收录的在册错题有 ${totalCount} 道。${details ? `按知识点统计：${details}。` : ''}${unclassifiedCount ? `另有 ${unclassifiedCount} 道暂无法按知识点展示。` : ''}错题分布只是复习线索，不代表考试成绩或能力全貌。`
    return { summary, totalCount, unclassifiedCount, items, generatedAt: now.toISOString() }
  }
}
