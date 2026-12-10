/** 观测模块（S19）：拍照识别与听写转写共用同一份落库实例。 */
import { Module } from '@nestjs/common'
import { SchedulerModule } from '@server/scheduler'
import { LlmObservationService } from './llm-observation.service'

@Module({
  imports: [SchedulerModule],
  providers: [LlmObservationService],
  exports: [LlmObservationService],
})
export class ObservabilityModule {}
