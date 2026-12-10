/**
 * 消费两条上游事件（S9 B 步，本片只消费、不发布）：
 * - `review.daily-plan-created.v1`（S6 每日 05:00 排完计划）→ 当日 16:30 复习提醒；
 * - `insight.weekly-report-generated.v1`（S7 周一 06:00 生成周报）→ 周一 08:00 周报提醒。
 *
 * 三条边界：
 * 1. 事件里**没有**收件账号，只有 childId：账号与昵称按 childId 问 account 要（内部只读）。
 *    查不通就抛错，让事件重投——绝不猜账号，猜错就是把别人孩子的推送发给陌生人。
 * 2. `plannedCount=0` 不写 outbox（当日无题不打扰）；S6 是「0 也发」，过滤在本片。
 * 3. 情绪字段只用于判断「这是周报，别碰它的内容」，**绝不进 extras、绝不进横幅**。
 */
import { Inject, Injectable, Module, type OnModuleInit } from '@nestjs/common'
import { logger } from '@server/log'
import { EVENT_BUS, type EventBus } from '@server/bus'
import {
  EVENT_TYPES,
  PUSH_ROUTES,
  type InsightWeeklyReportGeneratedPayload,
  type NotifyPushExtras,
  type ReviewDailyPlanCreatedPayload,
} from '@learna/contracts'
import type { Prisma } from '../../generated/client'
import { PrismaModule, PrismaService } from '../../prisma/prisma.module'
import { createNotifyTargetClient, type NotifyTargetClient } from '../clients/notify-target.client'
import { OutboxService } from '../outbox.service'
import { PushModule } from '../push/push.module'
import { reviewScheduleAt, weeklyScheduleAt } from '../schedule'
import { reviewReminderText, weeklyReportText } from '../templates'
import { NOTIFY_TARGET_CLIENT } from '../clients/notify-target.port'

@Injectable()
export class NotifyEventsConsumer implements OnModuleInit {
  constructor(
    @Inject(EVENT_BUS) private readonly bus: EventBus,
    @Inject(NOTIFY_TARGET_CLIENT) private readonly target: NotifyTargetClient,
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
  ) {}

  async onModuleInit(): Promise<void> {
    // 不 await：MQ 未就绪时后台重试，不阻塞服务启动
    void this.bus
      .subscribe(
        'notify',
        {
          bindingKeys: [EVENT_TYPES.reviewDailyPlanCreated, EVENT_TYPES.insightWeeklyReportGenerated],
          dedupStore: {
            seen: async (eventId) => Boolean(await this.prisma.consumedEvent.findUnique({ where: { eventId } })),
            markConsumed: async (eventId, envelope) => {
              await this.prisma.consumedEvent.upsert({
                where: { eventId },
                create: { eventId, eventType: envelope?.eventType ?? 'unknown', childId: envelope?.childId },
                update: {},
              })
            },
          },
        },
        async (envelope) => {
          // outbox 写入与 consumed 标记同事务：要么都成，要么都回滚让事件重投。
          // 推送本身在事务外（到点由 cron 领），推送失败不会把已消费的事实退回去。
          await this.prisma.$transaction(async (tx) => {
            await this.dispatch(envelope.eventType, envelope.payload, tx)
            await tx.consumedEvent.upsert({
              where: { eventId: envelope.eventId },
              create: {
                eventId: envelope.eventId,
                eventType: envelope.eventType,
                childId: envelope.childId ?? null,
              },
              update: {},
            })
          })
        },
      )
      .catch((error) => logger.error('[notify] subscribe failed', error))
  }

  private async dispatch(
    eventType: string,
    raw: unknown,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    if (eventType === EVENT_TYPES.reviewDailyPlanCreated) {
      return this.onDailyPlan(raw as ReviewDailyPlanCreatedPayload, tx)
    }
    if (eventType === EVENT_TYPES.insightWeeklyReportGenerated) {
      return this.onWeeklyReport(raw as InsightWeeklyReportGeneratedPayload, tx)
    }
  }

  /** 复习提醒：计划当日 16:30；当日 0 题不推（避免「有题等着你」结果点进去空的）。 */
  private async onDailyPlan(
    payload: ReviewDailyPlanCreatedPayload,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    if (!payload.childId || !payload.planDate) {
      throw new Error('daily-plan-created 缺少 childId/planDate')
    }
    if (payload.plannedCount <= 0) return

    const target = await this.target.resolve(payload.childId)
    const extras: NotifyPushExtras = {
      kind: 'REVIEW_REMINDER',
      childId: payload.childId,
      childName: target.nickname,
      route: PUSH_ROUTES.reviewToday,
      date: payload.planDate,
    }
    await this.outbox.record({
      accountId: target.parentId,
      childId: payload.childId,
      kind: 'REVIEW_REMINDER',
      targetDate: payload.planDate,
      scheduledFor: reviewScheduleAt(payload.planDate),
      alert: reviewReminderText(payload.plannedCount),
      extras,
      }, tx)
  }

  /** 周报提醒：那一周结束（周日）的次日周一 08:00；横幅只说「已生成」。 */
  private async onWeeklyReport(
    payload: InsightWeeklyReportGeneratedPayload,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    const weekEnd = payload.weekRange?.weekEnd
    if (!payload.childId || !weekEnd) {
      throw new Error('weekly-report-generated 缺少 childId/weekRange.weekEnd')
    }

    const target = await this.target.resolve(payload.childId)
    // hasSevereEmotionAlert 刻意不读：情绪提示只在 App 周报页里看，锁屏横幅一个字都不提
    const extras: NotifyPushExtras = {
      kind: 'WEEKLY_REPORT',
      childId: payload.childId,
      childName: target.nickname,
      route: PUSH_ROUTES.weeklyReport,
      date: weekEnd,
    }
    await this.outbox.record({
      accountId: target.parentId,
      childId: payload.childId,
      kind: 'WEEKLY_REPORT',
      targetDate: weekEnd,
      scheduledFor: weeklyScheduleAt(weekEnd),
      alert: weeklyReportText(target.nickname),
      extras,
      }, tx)
  }
}

@Module({
  imports: [PrismaModule, PushModule],
  providers: [
    NotifyEventsConsumer,
    OutboxService,
    {
      // 收件人解析走 account 的内部只读端点；测试可覆盖这个 token 换成桩
      provide: NOTIFY_TARGET_CLIENT,
      useFactory: () => createNotifyTargetClient(),
    },
  ],
  exports: [OutboxService, NOTIFY_TARGET_CLIENT],
})
export class NotifyEventsModule {}
