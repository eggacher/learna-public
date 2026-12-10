/**
 * 学情服务装配：Prisma（独立 schema insight）、消息总线、上游事件消费。
 * 周报调度（周一 06:00）在 B 步接入，沿用 @server/scheduler 单副本语义（D3/D7）。
 */
import { Module } from '@nestjs/common'
import { logger } from '@server/log'
import { BusModule } from '@server/bus'
import { SchedulerModule } from '@server/scheduler'
import { PrismaModule } from './prisma/prisma.module'
import { InsightsModule } from './insights/insights.module'
import { InsightEventsModule } from './events/insight-events.module'
import { InsightReconcileService } from './insights/insight-reconcile.service'
import { WeeklyReportService } from './insights/weekly-report.service'

@Module({
  imports: [
    BusModule.register({
      url: process.env.RABBITMQ_URL ?? 'amqp://localhost:5672',
      log: (message, error) => logger.info(message, error ?? ''),
    }),
    SchedulerModule,
    PrismaModule,
    InsightsModule,
    InsightEventsModule,
  ],
})
export class AppModule {
  constructor(
    private readonly weeklyReports: WeeklyReportService,
    private readonly reconcile: InsightReconcileService,
  ) {}

  onApplicationBootstrap(): void {
    // 周一 06:00 生成上一周周报（D7）。集成测试要独占生成入口，用 INSIGHT_SCHEDULER_ENABLED=false 关掉。
    if (process.env.INSIGHT_SCHEDULER_ENABLED === 'false') return
    this.weeklyReports.register()
    // 每日对账：事件丢了靠它收敛，不必等人工补跑
    this.reconcile.register()
  }
}
