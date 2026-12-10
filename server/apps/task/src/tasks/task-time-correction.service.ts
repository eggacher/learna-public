/**
 * 家长人工修正某天某项任务的实际起止（S33）。
 *
 * 为什么要单独存：自动值来自专注会话，「忘了点完成」或「先做后点开始」都会让时间失真，
 * 家长需要能补录/纠错。修正只影响回执展示，不改专注时长、不算达成率、不发事件——
 * 它是对记录时间的人工说明，不是新的学习证据。
 */
import { Injectable } from '@nestjs/common'
import { newId, ProblemError } from '@server/http'
import { PrismaService } from '../prisma/prisma.module'
import { requireTaskForChild } from './task-access'
import { shanghaiDayWindow } from './shanghai-day'

export interface CorrectionInput {
  date: string
  startedAt: string | null
  endedAt: string | null
}

/** body 字段一律按 unknown 收，手写校验保持与仓储一致（strict 模式下不信任客户端形状）。 */
export function validateCorrectionBody(body: unknown): CorrectionInput {
  const record = (body ?? {}) as Record<string, unknown>
  const date = typeof record.date === 'string' ? record.date.trim() : ''
  if (!date) {
    throw new ProblemError(400, 'TASK_DATE_INVALID', '请提供日期')
  }
  return {
    date,
    startedAt: parseInstant(record.startedAt, 'startedAt'),
    endedAt: parseInstant(record.endedAt, 'endedAt'),
  }
}

@Injectable()
export class TaskTimeCorrectionService {
  constructor(private readonly prisma: PrismaService) {}

  /** 写入或清除修正；返回这一天的回执行由调用方重查，避免两套算法。 */
  async correct(childId: string, taskId: string, input: CorrectionInput): Promise<void> {
    const window = shanghaiDayWindow(input.date)
    const now = new Date()
    const startedAt = input.startedAt ? new Date(input.startedAt) : null
    const endedAt = input.endedAt ? new Date(input.endedAt) : null

    for (const [label, value] of [['开始', startedAt], ['结束', endedAt]] as const) {
      if (value && (value < window.start || value >= window.end)) {
        throw new ProblemError(400, 'TASK_TIME_OUT_OF_DAY', `${label}时间必须落在所选日期内`)
      }
      // 「还没发生的时间」不能当实际记录：补录只能写在已经过去的时刻上。
      if (value && value > now) {
        throw new ProblemError(400, 'TASK_TIME_IN_FUTURE', `${label}时间不能晚于现在`)
      }
    }
    if (startedAt && endedAt && endedAt < startedAt) {
      throw new ProblemError(400, 'TASK_TIME_RANGE_INVALID', '结束时间不能早于开始时间')
    }

    await this.prisma.$transaction(async (transaction) => {
      const task = await requireTaskForChild(transaction, childId, taskId)
      const key = { taskId_date: { taskId: task.id, date: window.calendar } }
      // 两端都空＝撤销人工修正，回到会话自动值
      if (!startedAt && !endedAt) {
        await transaction.taskTimeCorrection.deleteMany({ where: { taskId, date: window.calendar } })
        return
      }
      await transaction.taskTimeCorrection.upsert({
        where: key,
        create: { id: newId(), childId, taskId, date: window.calendar, startedAt, endedAt },
        update: { startedAt, endedAt },
      })
    })
  }
}

/** ISO 时刻；空字符串等同于未填写，非法字符串直接 400，不静默丢弃。 */
function parseInstant(value: unknown, field: string): string | null {
  if (value === undefined || value === null || value === '') {
    return null
  }
  if (typeof value !== 'string') {
    throw new ProblemError(400, 'TASK_TIME_INVALID', `${field} 必须是 ISO 时间`)
  }
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) {
    throw new ProblemError(400, 'TASK_TIME_INVALID', `${field} 不是有效时间`)
  }
  return parsed.toISOString()
}
