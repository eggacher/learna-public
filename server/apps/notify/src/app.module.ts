/**
 * 通知服务装配：Prisma（独立 schema notify）、消息总线（消费两条上游事件）、定时调度（到点领取）。
 * 本片只消费、不发布（DDD：推送是订阅副作用，不是用例）。
 */
import { Module } from '@nestjs/common'
import { logger } from '@server/log'
import { BusModule } from '@server/bus'
import { SchedulerModule } from '@server/scheduler'
import { PrismaModule } from './prisma/prisma.module'
import { NotifyDispatchModule } from './notify/notify-dispatch.module'
import { NotifyModule } from './notify/notify.module'

@Module({
  imports: [
    PrismaModule,
    BusModule.register({
      url: process.env.RABBITMQ_URL ?? 'amqp://localhost:5672',
      log: (message, error) => logger.info(message, error ?? ''),
    }),
    SchedulerModule,
    NotifyModule,
    NotifyDispatchModule,
  ],
})
export class AppModule {}
