/** 观测模块（S19）：抽取 worker 用同一个落库实例。 */
import { Module } from '@nestjs/common'
import { SchedulerModule } from '@server/scheduler'
import { LlmObservationService } from './llm-observation.service'

@Module({
  imports: [SchedulerModule],
  providers: [LlmObservationService],
  exports: [LlmObservationService],
})
export class ObservabilityModule {}
