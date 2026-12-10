/**
 * 复习服务装配：Prisma（独立 schema review）、消息总线、事件消费、每日计划调度。
 * 调度器单副本语义（D3）：本服务暂不可水平多副本，与 task 一致。
 */
import { Module } from '@nestjs/common'
import { logger } from '@server/log'
import { BusModule } from '@server/bus'
import { SchedulerModule } from '@server/scheduler'
import { PrismaModule } from './prisma/prisma.module'
import { ReviewEventsModule } from './events/review-events.module'
import { ReviewsModule } from './reviews/reviews.module'
import { PlanService } from './reviews/plan.service'
import { ReconcileService } from './reviews/reconcile.service'

@Module({
  imports: [
    BusModule.register({
      url: process.env.RABBITMQ_URL ?? 'amqp://localhost:5672',
      log: (message, error) => logger.info(message, error ?? ''),
    }),
    SchedulerModule,
    PrismaModule,
    ReviewsModule,
    ReviewEventsModule,
  ],
})
export class AppModule {
  constructor(
    private readonly plan: PlanService,
    private readonly reconcile: ReconcileService,
  ) {}

  onApplicationBootstrap(): void {
    // 05:00 排计划：进程启动后注册一次，重跑幂等（见 PlanService）。
    // 集成测试要独占调度表，用 REVIEW_SCHEDULER_ENABLED=false 关掉系统任务。
    if (process.env.REVIEW_SCHEDULER_ENABLED === 'false') return
    this.plan.register()
    // 03:30 对账：补丢事件、收敛暂停与移出（REVIEW_RECONCILE_ENABLED=false 可关）。
    this.reconcile.register()
  }
}
