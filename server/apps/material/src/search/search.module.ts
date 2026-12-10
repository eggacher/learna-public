/**
 * 检索装配（B 步）：embedding、确认后索引、worker 与 internal 检索接口。
 */
import { Module } from '@nestjs/common'
import { EmbeddingModule } from './embedding.module'
import { MaterialIndexService } from './index.service'
import { IndexWorker } from './index-worker.service'
import { MaterialSearchService } from './search.service'
import { DictationService } from './dictation.service'
import { MaterialSearchController } from './search.controller'
import { EvalRunController } from './eval-run.controller'

@Module({
  imports: [EmbeddingModule],
  controllers: [MaterialSearchController, EvalRunController],
  providers: [MaterialIndexService, IndexWorker, MaterialSearchService, DictationService],
  exports: [MaterialIndexService, DictationService],
})
export class SearchModule {}
