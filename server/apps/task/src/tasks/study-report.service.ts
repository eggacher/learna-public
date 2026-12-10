/** 查询学情页任务回执与近七天专注计划达成情况。 */
import { Injectable } from '@nestjs/common'
import type { DailyReportStatus, DailyTaskReportResponse, FocusAchievementResponse, TaskSubject, TaskType } from '@learna/contracts'
import { PrismaService } from '../prisma/prisma.module'
import { Prisma } from '../generated/client'
import { toFocusSessionView } from './focus-session-support'
import { DAY_MS, shanghaiDateOf, shanghaiDayWindow } from './shanghai-day'

@Injectable()
export class StudyReportService {
  constructor(private readonly prisma: PrismaService) {}

  async focusAchievement(childId: string): Promise<FocusAchievementResponse> {
    const now = new Date()
    const today = shanghaiDayWindow(shanghaiDateOf(now))
    const sessions = await this.prisma.focusSession.findMany({
      where: { childId, state: 'FINISHED', startedAt: { gte: new Date(today.start.getTime() - 6 * DAY_MS), lt: today.end } },
      select: { plannedMinutes: true, focusDurationSec: true },
    })
    const eligible = sessions.filter((session) => session.plannedMinutes !== null && session.plannedMinutes > 0)
    const plannedSeconds = eligible.reduce((sum, session) => sum + (session.plannedMinutes ?? 0) * 60, 0)
    const focusSeconds = eligible.reduce((sum, session) => sum + (session.focusDurationSec ?? 0), 0)
    return {
      plannedSeconds,
      focusSeconds,
      sessionCount: eligible.length,
      missingPlanCount: sessions.length - eligible.length,
      ...(plannedSeconds > 0 ? { achievementRate: focusSeconds / plannedSeconds } : {}),
      measuredAt: now.toISOString(),
    }
  }

  async dailyReport(childId: string, date: string): Promise<DailyTaskReportResponse> {
    const now = new Date()
    const window = shanghaiDayWindow(date)
    // 任务、打卡和轮次可能并发更新，回执需要使用同一数据库快照。
    const tasks = await this.prisma.$transaction((transaction) => transaction.task.findMany({
      where: { childId, OR: [
        { type: 'REGULAR', planDate: window.calendar },
        { type: 'DAILY', createdAt: { lt: window.end }, OR: [{ status: { not: 'REMOVED' } }, { updatedAt: { gte: window.start } }] },
      ] },
      include: {
        checkIns: { where: { date: window.calendar } },
        focusSessions: { where: { startedAt: { gte: window.start, lt: window.end } }, include: { transitions: true } },
        timeCorrections: { where: { date: window.calendar } },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    }), { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })
    return {
      date,
      measuredAt: now.toISOString(),
      items: tasks.map((task) => {
        const correction = task.timeCorrections[0] ?? null
        // 实际起止优先取人工修正；没有修正才用会话与完成时刻推算。
        const sessionStarts = task.focusSessions.map((session) => session.startedAt)
        const sessionEnds = task.focusSessions
          .map((session) => session.finishedAt)
          .filter((finishedAt): finishedAt is Date => finishedAt !== null)
        const autoStartedAt = sessionStarts.length ? new Date(Math.min(...sessionStarts.map((value) => value.getTime()))) : null
        const completedToday = task.completedAt && task.completedAt >= window.start && task.completedAt < window.end
          ? task.completedAt
          : null
        const autoEndedAt = completedToday
          ?? (sessionEnds.length ? new Date(Math.max(...sessionEnds.map((value) => value.getTime()))) : null)
        const startedAt = correction?.startedAt ?? autoStartedAt
        const endedAt = correction?.endedAt ?? autoEndedAt

        let status: DailyReportStatus
        if (task.status === 'REMOVED') {
          status = 'REMOVED'
        } else if (task.type === 'DAILY') {
          status = task.checkIns.length ? 'CHECKED_IN' : 'NOT_CHECKED_IN'
        } else if (task.status === 'DONE' || task.status === 'OVERDUE_DONE') {
          status = task.status
        } else if (date < shanghaiDateOf(now)) {
          // 过去的日子不出现「进行中」：那天没收口的会话是历史残留，不是此刻在做。
          status = 'INCOMPLETE'
        } else if (task.focusSessions.some((session) => session.finishedAt === null)) {
          // 今天还有没收口的会话：孩子正在做，或离开后没收口——不猜是哪种，只说「进行中」。
          status = 'IN_PROGRESS'
        } else {
          status = 'PENDING'
        }
        return {
          taskId: task.id,
          title: task.title,
          subject: task.subject as TaskSubject,
          type: task.type as TaskType,
          status,
          completedAt: task.completedAt?.toISOString() ?? null,
          startedAt: startedAt?.toISOString() ?? null,
          endedAt: endedAt?.toISOString() ?? null,
          timeCorrected: correction !== null,
          focusSeconds: task.focusSessions.reduce((sum, session) => sum + toFocusSessionView(session, now).focusDurationSec, 0),
          sessionCount: task.focusSessions.length,
        }
      }),
    }
  }
}
