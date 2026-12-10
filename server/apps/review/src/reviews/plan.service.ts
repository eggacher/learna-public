/**
 * 每日计划（05:00 Asia/Shanghai）：把到期调度排进当天，受每日上限约束。
 *
 * 三条硬规则：
 * - AC-025 上限：排入数量不超过当日生效上限，不足不凑题；
 * - AC-026 积压：未完成项回队列，次日仍只在上限内排，不一次性叠加；
 * - 幂等重跑：已排入今日的项不会重复占额，重跑只补排未排的。
 */
import { Inject, Injectable } from '@nestjs/common'
import { logger } from '@server/log'
import { EVENT_TYPES } from '@learna/contracts'
import { EVENT_BUS, EventBus, makeEnvelope } from '@server/bus'
import { newId } from '@server/http'
import { SCHEDULER, Scheduler } from '@server/scheduler'
import { PrismaService } from '../prisma/prisma.module'
import { AccountLimitClient, InternalCallError } from './account.client'
import { dateOnly, shanghaiDate } from './schedules.service'

export interface PlanCandidate {
  id: string
  /** YYYY-MM-DD（上海日历日） */
  nextReviewDate: string
  firstReviewDate: string
}

/**
 * 积压排序（卡内技术项 #2）：最久到期者优先，同日按首次复习日先后，再按 id 稳定排序。
 * 抽成纯函数，AC-026 的排序分支可以直接测，不必起服务。
 */
export function selectForToday(candidates: PlanCandidate[], remaining: number): PlanCandidate[] {
  if (remaining <= 0) return []
  return [...candidates]
    .sort((left, right) => {
      if (left.nextReviewDate !== right.nextReviewDate) {
        return left.nextReviewDate < right.nextReviewDate ? -1 : 1
      }
      if (left.firstReviewDate !== right.firstReviewDate) {
        return left.firstReviewDate < right.firstReviewDate ? -1 : 1
      }
      return left.id < right.id ? -1 : left.id > right.id ? 1 : 0
    })
    .slice(0, remaining)
}

@Injectable()
export class PlanService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(EVENT_BUS) private readonly bus: EventBus,
    @Inject(SCHEDULER) private readonly scheduler: Scheduler,
    private readonly limits: AccountLimitClient,
  ) {}

  register(): void {
    this.scheduler.register({
      name: 'review-daily-plan',
      cronTime: '0 5 * * *',
      handler: async () => {
        await this.runDailyPlan()
      },
    })
  }

  /** 供集成测试与手工补跑调用；返回每个孩子的计划条数，便于断言。 */
  /**
   * 跑一次每日计划。
   *
   * childId 只给测试与人工补跑用：不带它就等于「给全库每个孩子排一次」，
   * 拿它去排未来某天会把真实用户的计划也一起挪走（集成测试踩过这个坑）。
   */
  async runDailyPlan(now: Date = new Date(), childId?: string): Promise<{ date: string; children: number }> {
    const today = shanghaiDate(now)
    // 回落也必须跟着作用域走：只排一个孩子时，不能顺手把别人的「今天」清成待复习
    await this.rolloverStaleDays(today, childId)

    const children = await this.prisma.reviewSchedule.findMany({
      where: {
        status: { in: ['AWAITING', 'SCHEDULED_TODAY', 'COMPLETED_TODAY'] },
        ...(childId ? { childId } : {}),
      },
      distinct: ['childId'],
      select: { childId: true },
    })

    for (const { childId } of children) {
      try {
        await this.planForChild(childId, today)
      } catch (error) {
        // 上限读不到就跳过这个孩子：宁可今天不排，也不能用错的上限排。
        if (error instanceof InternalCallError) {
          logger.warn(`[review] 跳过 ${childId} 的今日计划：${error.message}`)
          continue
        }
        throw error
      }
    }
    return { date: today, children: children.length }
  }

  /**
   * 跨日回落：昨天没做完的（SCHEDULED_TODAY）与昨天做完的（COMPLETED_TODAY）都回 AWAITING。
   * 未完成不算答错，只是继续留在队列里（AC-026）。
   *
   * 逐条写迁移日志而不是 updateMany：AC-028 要求状态变化可追溯，
   * 批量更新会让「这一天为什么回落」在日志里凭空消失。
   */
  private async rolloverStaleDays(today: string, childId?: string): Promise<void> {
    const stale = await this.prisma.reviewSchedule.findMany({
      where: {
        status: { in: ['SCHEDULED_TODAY', 'COMPLETED_TODAY'] },
        ...(childId ? { childId } : {}),
        OR: [{ plannedDate: null }, { plannedDate: { lt: dateOnly(today) } }],
      },
      select: { id: true, status: true },
      take: 500,
      orderBy: { id: 'asc' },
    })
    if (stale.length === 0) return

    await this.prisma.$transaction(async (tx) => {
      for (const row of stale) {
        await tx.reviewSchedule.update({
          where: { id: row.id },
          data: { status: 'AWAITING', plannedDate: null },
        })
        const last = await tx.reviewScheduleTransition.findFirst({
          where: { scheduleId: row.id },
          orderBy: { seq: 'desc' },
          select: { seq: true },
        })
        await tx.reviewScheduleTransition.create({
          data: {
            id: newId(),
            scheduleId: row.id,
            seq: (last?.seq ?? 0) + 1,
            fromStatus: row.status,
            toStatus: 'AWAITING',
            reason: 'DAY_ROLLOVER',
          },
        })
      }
    })
  }

  private async planForChild(childId: string, today: string): Promise<void> {
    const limit = (await this.limits.fetchEffectiveLimit(childId)).reviewLimit

    // 已经排进今天的（含已完成的）占额，重跑不会重复占。
    const plannedToday = await this.prisma.reviewSchedule.count({
      where: { childId, plannedDate: dateOnly(today), status: { in: ['SCHEDULED_TODAY', 'COMPLETED_TODAY'] } },
    })
    const remaining = Math.max(0, limit - plannedToday)

    const due = await this.prisma.reviewSchedule.findMany({
      where: { childId, status: 'AWAITING', nextReviewDate: { lte: dateOnly(today) } },
      select: { id: true, nextReviewDate: true, firstReviewDate: true },
    })
    const picked = selectForToday(
      due.map((row) => ({
        id: row.id,
        nextReviewDate: row.nextReviewDate.toISOString().slice(0, 10),
        firstReviewDate: row.firstReviewDate.toISOString().slice(0, 10),
      })),
      remaining,
    )

    if (picked.length > 0) {
      await this.prisma.$transaction(async (tx) => {
        await tx.reviewSchedule.updateMany({
          where: { id: { in: picked.map((item) => item.id) } },
          data: { status: 'SCHEDULED_TODAY', plannedDate: dateOnly(today) },
        })
        // 状态迁移逐条留痕：AC-028 要求「可追溯」，批量 updateMany 不写日志。
        for (const item of picked) {
          const last = await tx.reviewScheduleTransition.findFirst({
            where: { scheduleId: item.id },
            orderBy: { seq: 'desc' },
            select: { seq: true },
          })
          await tx.reviewScheduleTransition.create({
            data: {
              id: newId(),
              scheduleId: item.id,
              seq: (last?.seq ?? 0) + 1,
              fromStatus: 'AWAITING',
              toStatus: 'SCHEDULED_TODAY',
              reason: 'DAILY_PLAN',
            },
          })
        }
      })
    }

    const plannedCount = await this.prisma.reviewSchedule.count({
      where: { childId, plannedDate: dateOnly(today), status: { in: ['SCHEDULED_TODAY', 'COMPLETED_TODAY'] } },
    })
    await this.publishDailyPlan(childId, today, plannedCount)
  }

  /** 一个孩子一天只发一次（唯一约束），重跑只补发尚未发出的。 */
  private async publishDailyPlan(childId: string, planDate: string, plannedCount: number): Promise<void> {
    const row = await this.prisma.reviewDailyPlan.upsert({
      where: { childId_planDate: { childId, planDate: dateOnly(planDate) } },
      create: { childId, planDate: dateOnly(planDate), plannedCount },
      update: { plannedCount },
      select: { publishedAt: true },
    })
    if (row.publishedAt) return

    await this.bus.publish(
      makeEnvelope({
        eventType: EVENT_TYPES.reviewDailyPlanCreated,
        actor: { type: 'SCHEDULER', id: 'review-daily-plan' },
        traceId: newId(),
        childId,
        payload: { childId, planDate, plannedCount, version: 1 },
      }),
    )
    await this.prisma.reviewDailyPlan.update({
      where: { childId_planDate: { childId, planDate: dateOnly(planDate) } },
      data: { publishedAt: new Date() },
    })
  }
}
