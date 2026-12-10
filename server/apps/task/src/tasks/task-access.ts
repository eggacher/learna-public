/** 读取任务并校验归属与可用性；占用获取与专注开始共用同一组判定。 */
import type { Prisma } from '../generated/client'
import { ProblemError } from '@server/http'
import { todayShanghai } from '@server/clock'

export async function requireTaskForChild(tx: Prisma.TransactionClient, childId: string, taskId: string) {
  const task = await tx.task.findUnique({ where: { id: taskId } })
  if (!task) {
    throw new ProblemError(404, 'TASK_NOT_FOUND', '任务不存在')
  }
  if (task.childId !== childId) {
    throw new ProblemError(403, 'TASK_NOT_OWNED', '任务不属于当前孩子')
  }
  return task
}

/** 已完成或已移除的任务不能再开始专注；长期任务当天打卡后同理（不再有当日待办）。 */
export async function requireStartableTask(tx: Prisma.TransactionClient, childId: string, taskId: string) {
  const task = await requireTaskForChild(tx, childId, taskId)
  if (['DONE', 'OVERDUE_DONE', 'REMOVED'].includes(task.status)) {
    throw new ProblemError(409, 'TASK_NOT_AVAILABLE', '任务已完成或移除')
  }
  if (task.type === 'DAILY') {
    const date = new Date(`${todayShanghai()}T00:00:00Z`)
    const checkIn = await tx.dailyCheckIn.findUnique({ where: { taskId_date: { taskId, date } } })
    if (checkIn) {
      throw new ProblemError(409, 'TASK_NOT_AVAILABLE', '今天已完成打卡')
    }
  }
  return task
}
