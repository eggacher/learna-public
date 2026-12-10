/**
 * 消费错题侧四个事件（S6 A 步）：
 *   mistake.mistake-collected / source-eligibility-changed / removed-by-overturning / restored
 *
 * 订阅端只做分发；幂等由 SchedulesService 的三层保证（eventId、唯一约束、sourceVersion）。
 */
import { Global, Inject, Injectable, Module, OnModuleInit } from '@nestjs/common'
import { logger } from '@server/log'
import { EVENT_BUS, EventBus } from '@server/bus'
import {
  EVENT_TYPES,
  type MistakeCollectedPayload,
  type MistakeClassificationCorrectedPayload,
  type MistakeRemovedByOverturningPayload,
  type MistakeRestoredPayload,
  type MistakeSourceEligibilityChangedPayload,
} from '@learna/contracts'
import { PrismaService } from '../prisma/prisma.module'
import { SchedulesService } from '../reviews/schedules.service'
import { ReviewsModule } from '../reviews/reviews.module'

@Injectable()
export class MistakeEventsConsumer implements OnModuleInit {
  constructor(
    @Inject(EVENT_BUS) private readonly bus: EventBus,
    private readonly prisma: PrismaService,
    private readonly schedules: SchedulesService,
  ) {}

  async onModuleInit(): Promise<void> {
    // 不 await：MQ 未就绪时后台重试，不阻塞服务启动
    void this.bus
      .subscribe(
        'review',
        {
          bindingKeys: [
            EVENT_TYPES.mistakeCollected,
            EVENT_TYPES.mistakeClassificationCorrected,
            EVENT_TYPES.mistakeSourceEligibilityChanged,
            EVENT_TYPES.mistakeRemovedByOverturning,
            EVENT_TYPES.mistakeRestored,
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
          switch (envelope.eventType) {
            case EVENT_TYPES.mistakeCollected:
              await this.schedules.onCollected(envelope.payload as MistakeCollectedPayload)
              break
            case EVENT_TYPES.mistakeClassificationCorrected:
              await this.schedules.onClassificationCorrected(envelope.payload as MistakeClassificationCorrectedPayload)
              break
            case EVENT_TYPES.mistakeSourceEligibilityChanged:
              await this.schedules.onEligibilityChanged(
                envelope.payload as MistakeSourceEligibilityChangedPayload,
              )
              break
            case EVENT_TYPES.mistakeRemovedByOverturning:
              await this.schedules.onRemovedByOverturning(
                envelope.payload as MistakeRemovedByOverturningPayload,
              )
              break
            case EVENT_TYPES.mistakeRestored:
              await this.schedules.onRestored(envelope.payload as MistakeRestoredPayload)
              break
            default:
              logger.warn(`[review] ignored event ${envelope.eventType}`)
          }
        },
      )
      .catch((err) => logger.error('[review] subscribe failed', err))
  }
}

@Global()
@Module({
  // SchedulesService 由 ReviewsModule 提供并导出，这里只 import 不再重复注册。
  imports: [ReviewsModule],
  providers: [MistakeEventsConsumer],
})
export class ReviewEventsModule {}
