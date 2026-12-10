/**
 * 复习调度模块装配：写侧（事件消费）、计划（05:00）、读侧（今日复习）、
 * 出题与判定（worker + 端口替身）、作答端点。
 */
import { Module } from '@nestjs/common'
import { AccountLimitClient } from './account.client'
import { AccountProfileClient } from './account-profile.client'
import { AttemptsService } from './attempts.service'
import { AttemptsSnapshotService } from './attempts-snapshot.service'
import { ReviewAttemptsInternalController } from './attempts-internal.controller'
import { PracticesService } from './practices.service'
import { ReconcileService } from './reconcile.service'
import { ScheduleProgressService } from './schedule-progress.service'
import { ReviewAttemptsController } from './attempts.controller'
import { GenerationWorker } from './generation-worker.service'
import { GENERATOR, JUDGE } from './generation.port'
import { JudgingService } from './judging.service'
import { MistakeSnapshotClient } from './mistake.client'
import { PlanService } from './plan.service'
import { createLlmJudge } from './providers/answer-judge'
import { createFakeGenerator, createFakeJudge } from './providers/fake-providers'
import { createLlmGenerator } from './providers/question-generator'
import { ReviewImagesService } from './review-images.service'
import { PlanInternalController, ReviewHealthController, ReviewsController } from './reviews.controller'
import { SchedulesService } from './schedules.service'
import { TodayReviewService } from './today.service'
import { ReviewFilesController } from '../storage/files.controller'
import { ObservabilityModule } from '../observability/observability.module'
import { StorageModule } from '../storage/storage.module'

@Module({
  imports: [
    ObservabilityModule,
    StorageModule,
  ],
  providers: [
    SchedulesService,
    PlanService,
    TodayReviewService,
    AccountLimitClient,
    AccountProfileClient,
    MistakeSnapshotClient,
    GenerationWorker,
    JudgingService,
    AttemptsService,
    AttemptsSnapshotService,
    ReviewImagesService,
    PracticesService,
    ScheduleProgressService,
    ReconcileService,
    {
      // REVIEW_GENERATOR=llm 接真实模型；缺省用受控替身，测试与本地开发不花钱（与 S5 同约定）。
      provide: GENERATOR,
      useFactory: () =>
        (process.env.REVIEW_GENERATOR ?? 'fake').toLowerCase() === 'llm'
          ? createLlmGenerator()
          : createFakeGenerator(),
    },
    {
      provide: JUDGE,
      useFactory: () =>
        (process.env.REVIEW_JUDGE ?? 'fake').toLowerCase() === 'llm'
          ? createLlmJudge()
          : createFakeJudge(),
    },
  ],
  controllers: [
    ReviewsController,
    PlanInternalController,
    ReviewHealthController,
    ReviewAttemptsController,
    ReviewAttemptsInternalController,
    ReviewFilesController,
  ],
  // AppModule 要注册 05:00 计划与 03:30 对账的定时任务，故导出这两个服务。
  exports: [SchedulesService, PlanService, TodayReviewService, ReconcileService],
})
export class ReviewsModule {}
