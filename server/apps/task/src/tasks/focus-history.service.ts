/** 查询任务专注记录，统一使用上海日历日和会话开始时刻归属。 */
import { Injectable } from '@nestjs/common'
import { ProblemError } from '@server/http'
import { PrismaService } from '../prisma/prisma.module'
import { Prisma } from '../generated/client'
import { requireTaskForChild } from './task-access'
import { toFocusSessionView } from './focus-session-support'

@Injectable()
export class FocusHistoryService {
  constructor(private readonly prisma: PrismaService) {}

  async list(childId: string, taskId: string, date?: string, cursor?: string, rawLimit?: string) {
    await requireTaskForChild(this.prisma, childId, taskId)
    let startedAt: { gte: Date; lt: Date } | undefined
    if (date !== undefined) {
      const start = new Date(`${date}T00:00:00+08:00`)
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(start.getTime()) || new Date(start.getTime() + 8 * 3600000).toISOString().slice(0, 10) !== date) {
        throw new ProblemError(400, 'TASK_DATE_INVALID', '日期必须是有效的 YYYY-MM-DD')
      }
      startedAt = { gte: start, lt: new Date(start.getTime() + 86400000) }
    }
    const limit = rawLimit === undefined ? 20 : Number(rawLimit)
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      throw new ProblemError(400, 'TASK_LIMIT_INVALID', 'limit 须为 1 至 100 的整数')
    }
    let cursorId: string | undefined
    if (cursor !== undefined) {
      cursorId = Buffer.from(cursor, 'base64url').toString('utf8')
      if (!/^[0-9A-HJKMNP-TV-Z]{26}$/.test(cursorId) || Buffer.from(cursorId).toString('base64url') !== cursor) {
        throw new ProblemError(400, 'TASK_CURSOR_INVALID', '游标无效')
      }
    }
    const now = new Date()
    const where = { taskId, childId, startedAt }
    // 会话恰在查询时收口时，明细和累计必须读取同一个数据库快照。
    return this.prisma.$transaction(async (transaction) => {
      const cursorSession = cursorId
        ? await transaction.focusSession.findFirst({ where: { ...where, id: cursorId } })
        : null
      if (cursorId && !cursorSession) {
        throw new ProblemError(400, 'TASK_CURSOR_INVALID', '游标不属于当前记录')
      }
      const pageWhere = cursorSession
        ? { ...where, OR: [
            { startedAt: { lt: cursorSession.startedAt } },
            { startedAt: cursorSession.startedAt, id: { lt: cursorSession.id } },
          ] }
        : where
      const [sessions, totals, active] = await Promise.all([
        transaction.focusSession.findMany({
          where: pageWhere,
          include: { transitions: true },
          orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
          take: limit + 1,
        }),
        transaction.focusSession.aggregate({
          where: { ...where, state: 'FINISHED' },
          _sum: { focusDurationSec: true },
          _count: true,
        }),
        transaction.focusSession.findMany({
          where: { ...where, state: { not: 'FINISHED' } },
          include: { transitions: true },
        }),
      ])
      const items = sessions.slice(0, limit).map((session) => toFocusSessionView(session, now))
      const activeSeconds = active.reduce((sum, session) => sum + toFocusSessionView(session, now).focusDurationSec, 0)
      return {
        items,
        nextCursor: sessions.length > limit ? Buffer.from(items[items.length - 1].sessionId).toString('base64url') : null,
        focusDurationSec: (totals._sum.focusDurationSec ?? 0) + activeSeconds,
        sessionCount: totals._count + active.length,
        measuredAt: now.toISOString(),
      }
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })
  }
}
