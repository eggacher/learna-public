/** 创建手动任务，并在持久化后发布创建事件。 */
import { createHash } from 'node:crypto'
import { Inject, Injectable } from '@nestjs/common'
import { EVENT_TYPES } from '@learna/contracts'
import { EVENT_BUS, EventBus, makeEnvelope } from '@server/bus'
import { ProblemError, newId } from '@server/http'
import { PrismaService } from '../prisma/prisma.module'
import { validateCreateTask } from './task-validation'
import { todayShanghai as taskDate } from '@server/clock'

@Injectable()
export class TasksService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(EVENT_BUS) private readonly bus: EventBus,
  ) {}

  async create(
    childId: string,
    body: Record<string, unknown>,
    parentId: string,
    traceId: string,
  ): Promise<{ taskId: string }> {
    const input = validateCreateTask(body)
    const taskId = newId()
    const today = taskDate()
    // PostgreSQL DATE 表示上海日历日，而不是 UTC 时刻。
    const planDate = input.type === 'DAILY' ? null : new Date(`${today}T00:00:00Z`)
    await this.prisma.task.create({
      data: {
        id: taskId,
        childId,
        title: input.title,
        subject: input.subject,
        type: input.type,
        estimatedMinutes: input.estimatedMinutes,
        reminderTime: input.reminderTime,
        planDate,
      },
    })
    await this.bus.publish(
      makeEnvelope({
        eventType: EVENT_TYPES.taskCreated,
        childId,
        actor: { type: 'PARENT', id: parentId },
        traceId,
        payload: {
          taskId,
          childId,
          title: input.title,
          subject: input.subject,
          type: input.type ?? 'REGULAR',
          planDate: planDate ? today : null,
          source: 'MANUAL',
        },
      }),
    )
    return { taskId }
  }

  async createFromPhoto(
    childId: string,
    items: unknown,
    parentId: string,
    traceId: string,
    requestKey: unknown,
  ): Promise<{ taskIds: string[] }> {
    if (typeof requestKey !== 'string' || requestKey.length < 1 || requestKey.length > 128) {
      throw new ProblemError(400, 'TASK_IDEMPOTENCY_KEY_REQUIRED', '请提供有效的 Idempotency-Key')
    }
    if (!Array.isArray(items) || items.length === 0 || items.length > 50) {
      throw new ProblemError(400, 'TASK_PHOTO_ITEMS_INVALID', '请确认 1–50 条任务')
    }
    const inputs = items.map((item: unknown) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        throw new ProblemError(400, 'TASK_PHOTO_ITEMS_INVALID', '任务条目格式无效')
      }
      return validateCreateTask(item as Record<string, unknown>)
    })
    const today = taskDate()
    const taskIds = inputs.map(() => newId())
    const requestHash = createHash('sha256').update(JSON.stringify(inputs)).digest('hex')
    // 按孩子和请求键加事务锁，保证并发重试不会创建两批任务。
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${childId}), hashtext(${requestKey}))`
      const existing = await tx.photoBatchRequest.findUnique({ where: { childId_requestKey: { childId, requestKey } } })
      if (existing) {
        if (existing.requestHash !== requestHash) {
          throw new ProblemError(409, 'TASK_IDEMPOTENCY_KEY_REUSED', '同一请求标识不能用于不同任务')
        }
        return { taskIds: existing.taskIds, created: false }
      }
      for (const [index, item] of inputs.entries()) {
        await tx.task.create({
          data: {
            id: taskIds[index],
            childId,
            title: item.title,
            subject: item.subject,
            type: item.type,
            estimatedMinutes: item.estimatedMinutes,
            reminderTime: item.reminderTime,
            planDate: item.type === 'DAILY' ? null : new Date(`${today}T00:00:00Z`),
          },
        })
      }
      await tx.photoBatchRequest.create({ data: { childId, requestKey, requestHash, taskIds } })
      return { taskIds, created: true }
    })
    if (!result.created) {
      return { taskIds: result.taskIds }
    }
    for (const [index, item] of inputs.entries()) {
      await this.bus.publish(
        makeEnvelope({
          eventType: EVENT_TYPES.taskCreated,
          childId,
          actor: { type: 'PARENT', id: parentId },
          traceId,
          payload: {
            taskId: taskIds[index],
            childId,
            title: item.title,
            subject: item.subject,
            type: item.type ?? 'REGULAR',
            planDate: item.type === 'DAILY' ? null : today,
            source: 'PHOTO',
          },
        }),
      )
    }
    await this.bus.publish(
      makeEnvelope({
        eventType: EVENT_TYPES.taskTasksCreatedFromPhoto,
        childId,
        actor: { type: 'PARENT', id: parentId },
        traceId,
        payload: { childId, taskIds },
      }),
    )
    return { taskIds }
  }
}
