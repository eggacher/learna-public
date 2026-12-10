import { Module } from '@nestjs/common'
import { logger } from '@server/log'
import { BusModule } from '@server/bus'
import { PrismaModule } from './prisma/prisma.module'
import { AuthModule } from './auth/auth.module'
import { ChildrenModule } from './children/children.module'
import { S0Module } from './s0/s0.module'
import { TaskEventsModule } from './events/task-events.module'

@Module({
  imports: [
    BusModule.register({
      url: process.env.RABBITMQ_URL ?? 'amqp://localhost:5672',
      log: (msg, err) => logger.info(msg, err ?? ''),
    }),
    PrismaModule,
    AuthModule,
    S0Module,
    ChildrenModule,
    TaskEventsModule,
  ],
})
export class AppModule {}
