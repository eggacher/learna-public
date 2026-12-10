/**
 * 检索模块（R 小步）：语义切片、索引任务、混合召回与可选精排。
 *
 * 适配器全部可换：embedding 与 rerank 各自通过环境变量选择，
 * 缺省是受控替身，保证测试与本地开发不联网、不花钱。
 */
import { Module } from '@nestjs/common'
import { ObservabilityModule } from '../observability/observability.module'
import { PrismaModule } from '../prisma/prisma.module'
import { StorageModule } from '../storage/storage.module'
import { EMBEDDING } from './embedding.port'
import { IndexWorker } from './index-worker.service'
import { SemanticIndexService } from './index.service'
import { createFakeEmbedding } from './providers/fake-embedding'
import { createOpenAiEmbedding } from './providers/openai-embedding'
import { createFakeRerank, createLlmRerank } from './providers/rerank-providers'
import { createNoopRerank, RERANK } from './rerank.port'
import { SearchController, SearchInternalChildrenController, SearchInternalController } from './search.controller'
import { SemanticSearchService } from './search.service'

@Module({
  imports: [
    ObservabilityModule,
    PrismaModule,
    StorageModule,
  ],
  controllers: [SearchController, SearchInternalController, SearchInternalChildrenController],
  providers: [
    SemanticIndexService,
    SemanticSearchService,
    IndexWorker,
    {
      // EMBEDDING_PROVIDER=fake（默认）/ openai
      provide: EMBEDDING,
      useFactory: () =>
        (process.env.EMBEDDING_PROVIDER ?? 'fake').toLowerCase() === 'openai'
          ? createOpenAiEmbedding()
          : createFakeEmbedding(),
    },
    {
      // MISTAKE_RERANK=off（默认）/ fake / llm
      provide: RERANK,
      useFactory: () => {
        switch ((process.env.MISTAKE_RERANK ?? 'off').toLowerCase()) {
          case 'fake':
            return createFakeRerank()
          case 'llm':
            return createLlmRerank()
          default:
            return createNoopRerank()
        }
      },
    },
  ],
  exports: [SemanticIndexService, IndexWorker],
})
export class SearchModule {}
