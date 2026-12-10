/** 完成与移除的状态迁移：普通任务置完成、长期任务落当日打卡、移除置 REMOVED。 */
import { newId } from '@server/http'
import type { Prisma, Task } from '../generated/client'

export type TaskChangeAction = 'complete' | 'remove'

export interface TaskChangeOutcome {
  task: Task
  event: 'complete' | 'daily' | 'remove' | 'none'
  completedAt: Date | null
  isOverdue: boolean
}

/**
 * 在同一事务内执行状态迁移，幂等：重复完成返回 'none'，不重复发布事件。
 * 延期完成保留原始 planDate 并置 OVERDUE_DONE（AC-046）。
 */
export async function applyTaskChange(
  tx: Prisma.TransactionClient,
  task: Task,
  action: TaskChangeAction,
  today: string,
): Promise<TaskChangeOutcome> {
  if (action === 'remove') {
    const removed = await tx.task.update({ where: { id: task.id }, data: { status: 'REMOVED' } })
    return { task: removed, event: 'remove', completedAt: null, isOverdue: false }
  }
  if (task.type === 'DAILY') {
    const date = new Date(`${today}T00:00:00Z`)
    const existing = await tx.dailyCheckIn.findUnique({ where: { taskId_date: { taskId: task.id, date } } })
    if (existing) {
      return { task, event: 'none', completedAt: existing.createdAt, isOverdue: false }
    }
    const checkIn = await tx.dailyCheckIn.create({ data: { id: newId(), taskId: task.id, childId: task.childId, date } })
    return { task, event: 'daily', completedAt: checkIn.createdAt, isOverdue: false }
  }
  if (task.status === 'DONE' || task.status === 'OVERDUE_DONE') {
    return { task, event: 'none', completedAt: task.completedAt, isOverdue: task.status === 'OVERDUE_DONE' }
  }
  const isOverdue = !!task.planDate && task.planDate.toISOString().slice(0, 10) < today
  const completed = await tx.task.update({
    where: { id: task.id },
    data: { status: isOverdue ? 'OVERDUE_DONE' : 'DONE', completedAt: new Date() },
  })
  return { task: completed, event: 'complete', completedAt: completed.completedAt, isOverdue }
}
