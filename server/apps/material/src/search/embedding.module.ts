/**
 * Embedding 装配：按 EMBEDDING_PROVIDER 选实现（fake | openai，缺省 fake）。
 * 开关在进程启动那一刻定格（D 纪律）。
 */
import { Module } from '@nestjs/common'
import { EMBEDDING } from './embedding.port'
import { createFakeEmbedding } from './providers/fake-embedding'
import { createOpenAiEmbedding } from './providers/openai-embedding'

export function createEmbeddingPort() {
  if ((process.env.EMBEDDING_PROVIDER ?? 'fake') === 'openai') {
    return createOpenAiEmbedding()
  }
  return createFakeEmbedding()
}

@Module({
  providers: [{ provide: EMBEDDING, useFactory: createEmbeddingPort }],
  exports: [EMBEDDING],
})
export class EmbeddingModule {}
