/**
 * 抽取装配：按 EXTRACTION_PROVIDER 选实现（fake | openai，缺省 fake）。
 * 开关在服务进程启动那一刻定格，改 .env 需重启（D 纪律）。
 */
import { Module } from '@nestjs/common'
import { EXTRACTION } from './extraction.port'
import { createFakeExtraction } from './providers/fake-extraction'
import { createOpenAiExtraction } from './providers/openai-extraction'

export function createExtractionPort() {
  if ((process.env.EXTRACTION_PROVIDER ?? 'fake') === 'openai') {
    return createOpenAiExtraction()
  }
  return createFakeExtraction()
}

@Module({
  providers: [{ provide: EXTRACTION, useFactory: createExtractionPort }],
  exports: [EXTRACTION],
})
export class ExtractModule {}
