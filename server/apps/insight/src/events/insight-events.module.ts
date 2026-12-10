/**
 * 消费上游事件（S7 A 步）：review 的调度与作答、mistake 的收录/移出/资格变化、account 的孩子档案。
 *
 * 订阅端只做分发与字段解包；幂等与重算逻辑在 ProjectionService。
 * 为什么消费 mistake 的资格事件而不是只认 review：申诉暂停期间要把该错题的历史样本
 * 临时剔除（拍板 #6），这是 review 不知道的信息。
 */
import { Global, Inject, Injectable, Module, OnModuleInit } from '@nestjs/common'
import { logger } from '@server/log'
import { EVENT_BUS, EventBus } from '@server/bus'
import {
  EVENT_TYPES,
  type AccountChildProfileCreatedPayload,
  type MistakeCollectedPayload,
  type MistakeClassificationCorrectedPayload,
  type MistakeRemovedByOverturningPayload,
  type MistakeRestoredPayload,
  type MistakeSourceEligibilityChangedPayload,
  type ReviewAttemptCompletedPayload,
  type ReviewAttemptInvalidatedPayload,
  type ReviewScheduleCancelledPayload,
  type ReviewScheduleCreatedPayload,
  type TutorSevereEmotionDetectedPayload,
} from '@learna/contracts'
import { PrismaService } from '../prisma/prisma.module'
import { ProjectionService } from '../insights/projection.service'
import { InsightsModule } from '../insights/insights.module'

@Injectable()
export class UpstreamEventsConsumer implements OnModuleInit {
  constructor(
    @Inject(EVENT_BUS) private readonly bus: EventBus,
    private readonly prisma: PrismaService,
    private readonly projection: ProjectionService,
  ) {}

  async onModuleInit(): Promise<void> {
    // 不 await：MQ 未就绪时后台重试，不阻塞服务启动
    void this.bus
      .subscribe(
        'insight',
        {
          bindingKeys: [
            EVENT_TYPES.reviewScheduleCreated,
            EVENT_TYPES.reviewAttemptCompleted,
            EVENT_TYPES.reviewAttemptInvalidated,
            EVENT_TYPES.reviewScheduleCancelled,
            EVENT_TYPES.mistakeCollected,
            EVENT_TYPES.mistakeClassificationCorrected,
            EVENT_TYPES.mistakeRemovedByOverturning,
            EVENT_TYPES.mistakeSourceEligibilityChanged,
            EVENT_TYPES.mistakeRestored,
            EVENT_TYPES.accountChildProfileCreated,
            EVENT_TYPES.tutorSevereEmotionDetected,
          ],
          dedupStore: {
            seen: async (eventId) =>
              Boolean(await this.prisma.consumedEvent.findUnique({ where: { eventId } })),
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
          await this.dispatch(envelope.eventType, envelope.payload, envelope.occurredAt)
        },
      )
      .catch((err) => logger.error('[insight] subscribe failed', err))
  }

  private async dispatch(eventType: string, raw: unknown, occurredAt: string | undefined): Promise<void> {
    switch (eventType) {
      case EVENT_TYPES.reviewScheduleCreated:
        return this.projection.onScheduleCreated(raw as ReviewScheduleCreatedPayload)
      case EVENT_TYPES.reviewAttemptCompleted:
        return this.projection.onAttemptCompleted(raw as ReviewAttemptCompletedPayload)
      case EVENT_TYPES.reviewAttemptInvalidated:
        return this.projection.onAttemptInvalidated(raw as ReviewAttemptInvalidatedPayload)
      case EVENT_TYPES.reviewScheduleCancelled:
        return this.projection.onScheduleCancelled(raw as ReviewScheduleCancelledPayload)
      case EVENT_TYPES.mistakeCollected:
        return this.projection.onMistakeCollected(raw as MistakeCollectedPayload)
      case EVENT_TYPES.mistakeClassificationCorrected:
        return this.projection.onClassificationCorrected(raw as MistakeClassificationCorrectedPayload)
      case EVENT_TYPES.mistakeRemovedByOverturning: {
        const payload = raw as MistakeRemovedByOverturningPayload
        // 移出事件不带时间戳：移出是即时发布，信封时间就是移出时间（收录要等分类，才另带 collectedAt）
        return this.projection.onRemovedByOverturning(
          payload.childId,
          payload.mistakeId,
          occurredAt ? new Date(occurredAt) : new Date(),
        )
      }
      case EVENT_TYPES.mistakeSourceEligibilityChanged:
        return this.projection.onEligibilityChanged(raw as MistakeSourceEligibilityChangedPayload)
      case EVENT_TYPES.mistakeRestored:
        return this.projection.onRestored(raw as MistakeRestoredPayload)
      case EVENT_TYPES.tutorSevereEmotionDetected:
        // 只存定位与时刻：周报要的是「本周出现过」，不是孩子说了什么（PRD 4.6）
        return this.projection.onSevereEmotionDetected(raw as TutorSevereEmotionDetectedPayload)
      case EVENT_TYPES.accountChildProfileCreated: {
        const payload = raw as AccountChildProfileCreatedPayload
        return this.projection.onChildProfileCreated(payload.childId, payload.gradeLevel ?? null)
      }
      default:
        logger.warn(`[insight] ignored event ${eventType}`)
    }
  }
}

@Global()
@Module({
  imports: [InsightsModule],
  providers: [UpstreamEventsConsumer],
})
export class InsightEventsModule {}
