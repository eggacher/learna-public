/** account 订阅 task.# 事件：S0 验证消费链路（去重 → 落调试表 → ack） */
import { Global, Inject, Injectable, Module, OnModuleInit } from '@nestjs/common'
import { logger } from '@server/log'
import { EVENT_BUS, EventBus } from '@server/bus'
import { PrismaService } from '../prisma/prisma.module'

@Injectable()
export class TaskEventsConsumer implements OnModuleInit {
  constructor(
    @Inject(EVENT_BUS) private readonly bus: EventBus,
    private readonly prisma: PrismaService,
  ) {}

  async onModuleInit(): Promise<void> {
    // 不 await：MQ 未就绪时后台重试，不阻塞服务启动
    void this.bus
      .subscribe(
        'account',
        {
          bindingKeys: ['task.#'],
          dedupStore: {
            seen: async (eventId) => Boolean(await this.prisma.consumedEvent.findUnique({ where: { eventId } })),
            markConsumed: async (eventId) => {
              await this.prisma.consumedEvent.upsert({ where: { eventId }, create: { eventId }, update: {} })
            },
          },
        },
        async (envelope) => {
          await this.prisma.s0DebugEvent.create({
            data: {
              eventId: envelope.eventId,
              eventType: envelope.eventType,
              childId: envelope.childId,
              traceId: envelope.traceId,
              occurredAt: new Date(envelope.occurredAt),
            },
          })
          logger.info(`[account] consumed ${envelope.eventType} ${envelope.eventId}`)
        },
      )
      .catch((err) => logger.error('[account] subscribe failed', err))
  }
}

@Global()
@Module({
  providers: [TaskEventsConsumer],
})
export class TaskEventsModule {}
