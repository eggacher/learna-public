/**
 * 流水线装配：TUTOR_PIPELINE=llm 走真实模型，缺省 fake（受控替身，测试与本地不花钱）。
 * 分类与生成同开关：两者要一起换才有意义（真模型分类 + 替身生成会产出牛头不对马嘴的文案）。
 */
import { createInsightProjectionClient } from '../clients/insight-projection.client'
import { createMaterialSearchClient } from '../clients/material-search.client'
import { createMistakeSearchClient } from '../clients/mistake-search.client'
import type { ReplyPipelinePort } from '../reply-pipeline.port'
import { createFakeClassifier } from './providers/fake-classifier'
import { createFakeGenerator } from './providers/fake-generator'
import { createFakePhotoDictation } from './providers/fake-photo-dictation'
import { observeFakeClassifier, observeFakeGenerator } from './providers/observed-fakes'
import { createLlmClassifier } from './providers/llm-classifier'
import { createLlmGenerator } from './providers/llm-generator'
import { createLlmPhotoDictation } from './providers/llm-photo-dictation'
import { createTutorPipeline } from './tutor-pipeline'

export function createPipelineFromEnv(): ReplyPipelinePort {
  const useLlm = (process.env.TUTOR_PIPELINE ?? 'fake').toLowerCase() === 'llm'
  return createTutorPipeline({
    classifier: useLlm ? createLlmClassifier() : observeFakeClassifier(createFakeClassifier()),
    generator: useLlm ? createLlmGenerator() : observeFakeGenerator(createFakeGenerator()),
    retrieval: createMistakeSearchClient(),
    materials: createMaterialSearchClient(),
    projection: createInsightProjectionClient(),
    // 拍照听写提取随 TUTOR_PIPELINE 一起切：假栈不联网，门禁结果可回归
    photo: useLlm ? createLlmPhotoDictation() : createFakePhotoDictation(),
  })
}
