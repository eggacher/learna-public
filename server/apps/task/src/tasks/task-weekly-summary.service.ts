/**
 * 任务周统计（S7 拍板 #5）：口径由持有 planDate 与延期状态机的 task 服务计算，
 * 学情服务只读、不重建状态机（D1：同步只读查询过 ACL）。
 *
 * 四类计数按**时间窗**判定，不按状态字面判定：
 * 完成类看 completedAt 是否落窗，未完成看「planDate 落窗且在周末前没完成」。
 * 这样跨周补做天然是「上周未完成、本周延期完成」（AC-046），
 * 也不依赖周报生成时刻与完成时刻谁先谁后。
 */
import { Injectable } from '@nestjs/common'
import type { TaskWeeklySummary } from '@learna/contracts'
import { PrismaService } from '../prisma/prisma.module'

/** 长期任务（如「每天读英语绘本」）没有计划日期，不进四类计数。 */
const ONE_OFF_TYPES = { not: 'DAILY' } as const

@Injectable()
export class TaskWeeklySummaryService {
  constructor(private readonly prisma: PrismaService) {}

  async summarize(childId: string, weekStart: string): Promise<TaskWeeklySummary> {
    const start = new Date(`${weekStart}T00:00:00Z`)
    const end = new Date(start.getTime() + 7 * 24 * 60 * 60 * 1000)
    // 日期列用 UTC 零点表示日历日；时刻列需要转换为上海周边界。
    const window = { gte: start, lt: end }
    const instantWindow = { gte: new Date(start.getTime() - 8 * 3600000), lt: new Date(end.getTime() - 8 * 3600000) }

    const [onTimeCompleted, overdueCompleted, removed, incomplete, focusSessions, dailyCheckInCount] =
      await Promise.all([
        // 按期完成：完成时还没过期，状态机已物化为 DONE
        this.prisma.task.count({
          where: { childId, standaloneDictation: false, type: ONE_OFF_TYPES, status: 'DONE', completedAt: instantWindow },
        }),
        // 延期完成：完成时已过计划日，状态机物化为 OVERDUE_DONE（保留原 planDate）
        this.prisma.task.count({
          where: { childId, standaloneDictation: false, type: ONE_OFF_TYPES, status: 'OVERDUE_DONE', completedAt: instantWindow },
        }),
        // 已移除：移除没有单独时间列，用 updatedAt（移除是终态，之后不再写该行，时间稳定）
        this.prisma.task.count({
          where: { childId, standaloneDictation: false, type: ONE_OFF_TYPES, status: 'REMOVED', updatedAt: instantWindow },
        }),
        // 未完成：计划日在本周，但到周末仍没有完成记录（跨周补做也算上周未完成）
        this.prisma.task.count({
          where: { childId, standaloneDictation: false, type: ONE_OFF_TYPES, planDate: window, NOT: { completedAt: { lt: instantWindow.lt } } },
        }),
        this.prisma.focusSession.findMany({
          where: { childId, startedAt: instantWindow, focusDurationSec: { not: null } },
          select: { focusDurationSec: true },
        }),
        // 长期任务没有计划日期，进不了四类；用打卡次数单独体现「这周坚持了几天」
        this.prisma.dailyCheckIn.count({ where: { childId, date: window } }),
      ])

    // 专注用时不含求助：focusDurationSec 与 helpDurationSec 是分开记的，这里只取前者
    const focusSeconds = focusSessions.reduce((total, session) => total + (session.focusDurationSec ?? 0), 0)

    return {
      taskSummary: { onTimeCompleted, overdueCompleted, removed, incomplete },
      focusSeconds,
      dailyCheckInCount,
    }
  }
}
