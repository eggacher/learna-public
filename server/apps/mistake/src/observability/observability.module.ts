/**
 * 观测模块（S19 P0）：LlmCall 落库与清理只需要一份实例，
 * 错题收录链路（MistakesModule）与检索索引链路（SearchModule）共用。
 */
import { Module } from '@nestjs/common'
import { SchedulerModule } from '@server/scheduler'
import { LlmObservationService } from './llm-observation.service'

@Module({
  imports: [SchedulerModule],
  providers: [LlmObservationService],
  exports: [LlmObservationService],
})
export class ObservabilityModule {}
