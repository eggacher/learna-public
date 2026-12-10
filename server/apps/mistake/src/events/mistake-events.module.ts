/**
 * 消费批改侧四个事件（S5 C 小步）：
 *   grading.photo-graded.v1 / appeal-submitted / appeal-resolved / overturned
 *
 * 幂等分两层：
 * 1. eventId 去重（D6，至少一次投递），由 bus 的 dedupStore 走 mistake.ConsumedEvent；
 * 2. revision 收敛（乱序/重复的业务级判据），在 EligibilityService 里。
 * 两层都要有：只看 eventId 挡不住「同一 revision 换了 eventId 重投」的场景。
 */
import { Global, Inject, Injectable, Module, OnModuleInit } from '@nestjs/common'
import { logger } from '@server/log'
import { EVENT_BUS, EventBus } from '@server/bus'
import { EVENT_TYPES } from '@learna/contracts'
import type {
  GradingAppealResolvedPayload,
  GradingAppealSubmittedPayload,
  GradingOverturnedPayload,
  GradingPhotoGradedPayload,
} from '@learna/contracts'
import { PrismaService } from '../prisma/prisma.module'
import { EligibilityService } from '../mistakes/eligibility.service'

@Injectable()
export class GradingEventsConsumer implements OnModuleInit {
  constructor(
    @Inject(EVENT_BUS) private readonly bus: EventBus,
    private readonly prisma: PrismaService,
    private readonly eligibility: EligibilityService,
  ) {}

  async onModuleInit(): Promise<void> {
    // 不 await：MQ 未就绪时后台重试，不阻塞服务启动
    void this.bus
      .subscribe(
        'mistake',
        {
          bindingKeys: [
            EVENT_TYPES.gradingPhotoGraded,
            EVENT_TYPES.gradingAppealSubmitted,
            EVENT_TYPES.gradingAppealResolved,
            EVENT_TYPES.gradingOverturned,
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
            case EVENT_TYPES.gradingPhotoGraded:
              await this.eligibility.onPhotoGraded(envelope.payload as GradingPhotoGradedPayload)
              break
            case EVENT_TYPES.gradingAppealSubmitted:
              await this.eligibility.onAppealSubmitted(envelope.payload as GradingAppealSubmittedPayload)
              break
            case EVENT_TYPES.gradingAppealResolved:
              await this.eligibility.onAppealResolved(envelope.payload as GradingAppealResolvedPayload)
              break
            case EVENT_TYPES.gradingOverturned:
              await this.eligibility.onOverturned(envelope.payload as GradingOverturnedPayload)
              break
            default:
              // 未订阅的事件不会到这里；真到了就明确忽略，避免静默吞掉。
              logger.warn(`[mistake] ignored event ${envelope.eventType}`)
          }
        },
      )
      .catch((err) => logger.error('[mistake] subscribe failed', err))
  }
}

@Global()
@Module({
  providers: [GradingEventsConsumer, EligibilityService],
  exports: [EligibilityService],
})
export class MistakeEventsModule {}
