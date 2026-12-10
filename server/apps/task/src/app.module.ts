import { Module } from '@nestjs/common'
import { logger } from '@server/log'
import { BusModule } from '@server/bus'
import { SchedulerModule } from '@server/scheduler'
import { PrismaModule } from './prisma/prisma.module'
import { TasksModule } from './tasks/tasks.module'

@Module({
  imports: [
    BusModule.register({
      url: process.env.RABBITMQ_URL ?? 'amqp://localhost:5672',
      log: (msg, err) => logger.info(msg, err ?? ''),
    }),
    PrismaModule,
    SchedulerModule,
    TasksModule,
  ],
})
export class AppModule {}
