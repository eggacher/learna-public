/**
 * 学情模块：投影写入（事件消费用）、学情只读查询、周报生成与查询。
 * ProjectionService 与 WeeklyReportService 导出给事件模块与调度装配复用。
 */
import { Module } from '@nestjs/common'
import { InsightHealthController, InsightInternalController, InsightProjectionInternalController, InsightsController } from './insights.controller'
import { InsightReconcileService } from './insight-reconcile.service'
import { TruthClient } from './truth.client'
import { InsightsQueryService } from './insights-query.service'
import { InferredClueService } from './inferred-clue.service'
import { WeakPointSummaryService } from './weak-point-summary.service'
import { ProjectionService } from './projection.service'
import { TaskClient } from './task.client'
import { WeeklyReportController, WeeklyReportInternalController } from './weekly-report.controller'
import { WeeklyReportQueryService } from './weekly-report-query.service'
import { WeeklyReportService } from './weekly-report.service'

@Module({
  controllers: [
    InsightsController,
    WeeklyReportController,
    WeeklyReportInternalController,
    InsightInternalController,
    InsightProjectionInternalController,
    InsightHealthController,
  ],
  providers: [
    InsightsQueryService,
    WeakPointSummaryService,
    InferredClueService,
    ProjectionService,
    TaskClient,
    WeeklyReportQueryService,
    WeeklyReportService,
    TruthClient,
    InsightReconcileService,
  ],
  exports: [ProjectionService, WeeklyReportService, InsightReconcileService],
})
export class InsightsModule {}
