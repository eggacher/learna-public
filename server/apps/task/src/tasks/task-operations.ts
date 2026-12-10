/** 今日任务查询、完成与移除、调整预计用时：在任务行锁内处理并发写入，并联动收口专注会话。 */
import { Inject, Injectable } from '@nestjs/common'
import { EVENT_TYPES } from '@learna/contracts'
import { EVENT_BUS, EventBus, makeEnvelope } from '@server/bus'
import { ProblemError } from '@server/http'
import { PrismaService } from '../prisma/prisma.module'
import type { Prisma, Task } from '../generated/client'
import { todayShanghai as taskDate } from '@server/clock'
import { focusSessionFinishedEvent } from './focus-events'
import { FocusSessionService } from './focus-session.service'
import { applyTaskChange } from './task-completion'
import { lockTaskRow, dropOccupancy, isOccupancyActive } from './task-occupancy-lease'
import { requireTaskForChild } from './task-access'
import { validateUpdateTask } from './task-validation'

function toTaskView(task: Task, status = task.status, completedAt = task.completedAt) {
  // 听写任务带词表快照：孩子端任务列表点进听写页直接用，不再回查词表
  const dictation = task.type === 'DICTATION' ? parseDictationDetail(task.payload) : undefined
  return {
    taskId: task.id,
    childId: task.childId,
    title: task.title,
    subject: task.subject,
    type: task.type,
    status,
    planDate: task.planDate?.toISOString().slice(0, 10) ?? null,
    estimatedMinutes: task.estimatedMinutes,
    reminderTime: task.reminderTime,
    completedAt: completedAt?.toISOString() ?? null,
    createdAt: task.createdAt.toISOString(),
    ...(dictation ? { dictation } : {}),
  }
}

/** payload 是请求构造的数据：形状不符当没有，不让坏数据挡住任务列表。 */
function parseDictationDetail(payload: unknown) {
  const data = payload as { words?: unknown; lastResult?: unknown } & Record<string, unknown> | null
  if (!data || !Array.isArray(data.words) || data.words.length === 0) return undefined
  const { lastResult, ...dictationPayload } = data
  return {
    payload: dictationPayload,
    lastResult: Array.isArray(lastResult) ? lastResult : null,
  }
}

@Injectable()
export class TaskOperations {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(EVENT_BUS) private readonly bus: EventBus,
    private readonly focus: FocusSessionService,
  ) {}

  async listToday(childId: string) {
    const today = taskDate()
    const date = new Date(`${today}T00:00:00Z`)
    const tasks = await this.prisma.task.findMany({
      where: { childId, standaloneDictation: false, status: { not: 'REMOVED' } },
      include: { checkIns: { where: { date } } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    })
    const groups: Record<'overdue' | 'today' | 'daily' | 'done', ReturnType<typeof toTaskView>[]> = {
      overdue: [],
      today: [],
      daily: [],
      done: [],
    }
    for (const task of tasks) {
      if (task.type === 'DAILY') {
        if (task.checkIns.length) {
          groups.done.push(toTaskView(task, 'DONE', task.checkIns[0].createdAt))
        } else {
          groups.daily.push(toTaskView(task))
        }
        continue
      }
      if (task.status === 'DONE' || task.status === 'OVERDUE_DONE') {
        if (task.completedAt && taskDate(task.completedAt) === today) {
          groups.done.push(toTaskView(task))
        }
        continue
      }
      if (task.planDate && task.planDate.toISOString().slice(0, 10) < today) {
        groups.overdue.push(toTaskView(task, 'OVERDUE_PENDING'))
        continue
      }
      if (task.planDate?.toISOString().slice(0, 10) === today) {
        groups.today.push(toTaskView(task))
      }
    }
    return groups
  }

  async changeTask(
    childId: string,
    taskId: string,
    parentId: string,
    traceId: string,
    action: 'complete' | 'remove',
    leaseId?: unknown,
  ) {
    const today = taskDate()
    const result = await this.prisma.$transaction(async (tx) => {
      await lockTaskRow(tx, taskId)
      const task = await requireTaskForChild(tx, childId, taskId)
      if (task.status === 'REMOVED') {
        throw new ProblemError(409, 'TASK_ALREADY_REMOVED', '任务已移除')
      }
      await requireOccupancyLease(tx, taskId, leaseId)
      const outcome = await applyTaskChange(tx, task, action, today)
      // 完成或移除后任务不再可用：占用必须释放，即使从未开过专注会话。
      await dropOccupancy(tx, taskId)
      // 会话与占用在同一事务收口，不该残留专注状态。
      const settled = await this.focus.settleActiveSession(tx, taskId, new Date())
      return { ...outcome, settled }
    })
    const actor = { type: 'PARENT' as const, id: parentId }
    if (result.event === 'remove') {
      await this.bus.publish(
        makeEnvelope({
          eventType: EVENT_TYPES.taskRemoved,
          childId,
          actor,
          traceId,
          payload: { taskId, childId, type: result.task.type },
        }),
      )
    }
    if (result.event === 'complete' || result.event === 'daily') {
      await this.bus.publish(
        makeEnvelope({
          eventType: EVENT_TYPES.taskCompleted,
          childId,
          actor,
          traceId,
          payload: {
            taskId,
            childId,
            type: result.task.type,
            completedAt: result.completedAt!.toISOString(),
            isOverdue: result.isOverdue,
          },
        }),
      )
    }
    if (result.event === 'daily') {
      await this.bus.publish(
        makeEnvelope({
          eventType: EVENT_TYPES.taskDailyCheckInRecorded,
          childId,
          actor,
          traceId,
          payload: { taskId, childId, date: today },
        }),
      )
    }
    if (result.settled) {
      await this.bus.publish(focusSessionFinishedEvent(result.settled, { parentId, traceId }))
    }
    return toTaskView(
      result.task,
      result.task.type === 'DAILY' && action === 'complete' ? 'DONE' : result.task.status,
      result.completedAt ?? result.task.completedAt,
    )
  }

  /** 调整预计用时：专注未开始（无任一设备的活占用）才允许；已移除任务不可改。 */
  async updateEstimatedMinutes(childId: string, taskId: string, input: unknown): Promise<ReturnType<typeof toTaskView>> {
    const { estimatedMinutes } = validateUpdateTask(input)
    const task = await this.prisma.$transaction(async (tx) => {
      await lockTaskRow(tx, taskId)
      const task = await requireTaskForChild(tx, childId, taskId)
      if (task.status === 'REMOVED') {
        throw new ProblemError(409, 'TASK_ALREADY_REMOVED', '任务已移除')
      }
      const occupancy = await tx.taskOccupancy.findUnique({ where: { taskId } })
      // 专注已开始（任一设备持有活占用）就锁定时长，避免跑动中的倒计时被外部拉扯；
      // 过期占用视同无占用，与完成/移除的接管口径一致。
      if (occupancy && isOccupancyActive(occupancy, new Date())) {
        throw new ProblemError(409, 'TASK_FOCUS_ACTIVE', '专注进行中，暂不能调整时长')
      }
      return tx.task.update({ where: { id: taskId }, data: { estimatedMinutes } })
    })
    // 时长不属于状态流转，不发领域事件；列表/详情重取即见新值。
    return toTaskView(task)
  }
}

/**
 * 占用期间只能由持有设备完成或移除（PRD 7.3：另一设备不能抢占或覆盖）。
 * 无占用时允许不带凭据操作；但客户端带着凭据过来却无占用，说明它手里的状态已过期，
 * 回 409 让其刷新，避免“以为自己在专注”的误操作。
 * 占用已过期（心跳停超 60s）视同无占用：原设备异常断开/重装后无需人工解除即可完成或移除，
 * 与开专注时的接管口径一致；行内顺手清掉残留行，避免长期拦截后续操作。
 */
async function requireOccupancyLease(
  tx: Prisma.TransactionClient,
  taskId: string,
  leaseId: unknown,
): Promise<void> {
  if (leaseId !== undefined && (typeof leaseId !== 'string' || !leaseId)) {
    throw new ProblemError(400, 'TASK_LEASE_INVALID', '占用凭据无效')
  }
  const occupancy = await tx.taskOccupancy.findUnique({ where: { taskId } })
  const active = isOccupancyActive(occupancy, new Date()) ? occupancy : null
  // 过期占用顺手清掉：残留行不再拦截后续操作（开专注/心跳/移除）。
  if (occupancy && !active) {
    await dropOccupancy(tx, taskId)
  }
  if (active && active.leaseId !== leaseId) {
    throw new ProblemError(409, 'TASK_OCCUPIED', '任务正在另一台设备使用', { deviceId: active.deviceId })
  }
  if (!active && leaseId !== undefined) {
    throw new ProblemError(409, 'TASK_LEASE_CHANGED', '设备占用已失效或属于其他设备')
  }
}
