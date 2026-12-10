/**
 * 每日跨日收口（D7）：00:05 Asia/Shanghai 执行，幂等可重跑。
 * ① 普通任务 PENDING 且 planDate 早于今天 → OVERDUE_PENDING 落库，让「延期」成为真实状态迁移。
 * ② 前日及更早开始、占用已过期或不存在的会话 → 强制结算收口，避免异常断开永久悬挂。
 * 长期任务「漏打」不补写，由查询按日期推导（DDD 4.2）。
 */
import { Inject, Injectable } from '@nestjs/common'
import { EVENT_BUS, EventBus } from '@server/bus'
import { todayShanghai } from '@server/clock'
import { PrismaService } from '../prisma/prisma.module'
import { focusSessionFinishedEvent } from './focus-events'
import { settleSessionInTransaction, type SettledSession } from './focus-session-settlement'
import { isOccupancyActive, lockTaskRow } from './task-occupancy-lease'

export interface RolloverResult {
  markedOverdue: number
  settledSessionIds: string[]
}

const SCHEDULER_ACTOR = { parentId: 'task-rollover', traceId: 'task.rollover', actorType: 'SCHEDULER' as const }

@Injectable()
export class TaskRollover {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(EVENT_BUS) private readonly bus: EventBus,
  ) {}

  async run(now: Date = new Date()): Promise<RolloverResult> {
    const today = todayShanghai(now)
    const markedOverdue = await this.markOverdueTasks(today)
    const settled = await this.settleStaleSessions(now, today)
    for (const session of settled) {
      await this.bus.publish(focusSessionFinishedEvent(session, SCHEDULER_ACTOR))
    }
    return { markedOverdue, settledSessionIds: settled.map((session) => session.sessionId) }
  }

  /** 条件本身幂等：已迁移的任务不会再命中，重跑只返回 0。 */
  private async markOverdueTasks(today: string): Promise<number> {
    const dayStart = new Date(`${today}T00:00:00Z`)
    const result = await this.prisma.task.updateMany({
      where: { type: 'REGULAR', status: 'PENDING', planDate: { lt: dayStart } },
      data: { status: 'OVERDUE_PENDING' },
    })
    return result.count
  }

  /**
   * 只收口「占用已失效」的跨日会话：心跳仍在说明设备还在计时（跨零点继续学习），
   * 强行收口会把真实专注截断。结算时刻取最后一次迁移，宁可少算也不虚增。
   */
  private async settleStaleSessions(now: Date, today: string): Promise<SettledSession[]> {
    const dayStart = new Date(`${today}T00:00:00+08:00`)
    const stale = await this.prisma.focusSession.findMany({
      where: { state: { not: 'FINISHED' }, startedAt: { lt: dayStart } },
      include: { transitions: true, task: { include: { occupancy: true } } },
    })
    const settled: SettledSession[] = []
    for (const session of stale) {
      if (isOccupancyActive(session.task.occupancy, now)) {
        continue
      }
      const lastActivityAt = session.transitions.reduce(
        (latest, transition) => (transition.occurredAt > latest ? transition.occurredAt : latest),
        session.startedAt,
      )
      const outcome = await this.prisma.$transaction(async (tx) => {
        await lockTaskRow(tx, session.taskId)
        return settleSessionInTransaction(tx, session.id, lastActivityAt)
      })
      settled.push(outcome)
    }
    return settled
  }
}
