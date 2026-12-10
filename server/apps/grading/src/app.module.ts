import { Module } from '@nestjs/common'
import { logger } from '@server/log'
import { BusModule } from '@server/bus'
import { PrismaModule } from './prisma/prisma.module'
import { GradingModule } from './grading/grading.module'
import { PipelineModule } from './pipeline/pipeline.module'
import { StorageModule } from './storage/storage.module'

@Module({
  imports: [
    BusModule.register({
      url: process.env.RABBITMQ_URL ?? 'amqp://localhost:5672',
      log: (msg, err) => logger.info(msg, err ?? ''),
    }),
    PrismaModule,
    StorageModule,
    GradingModule,
    PipelineModule,
  ],
})
export class AppModule {}
