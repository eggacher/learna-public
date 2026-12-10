/**
 * 流水线装配：按 `GRADING_PROVIDER` 选择真实供应商或受控替身。
 *
 * 默认就是替身（fake）：宁可默认不花钱、明确标注是合成结果，
 * 也不能让服务在没配凭据时偷偷跑真实调用。
 * 选真实供应商但缺凭据时**启动即失败**，不静默回落到替身（否则会产出假报告）。
 * 百度档已退役（S11 拍板）：GPU 档接管增强+切题，判题仍走视觉模型；
 * 视觉分栏 resolver 仅剩历史测试引用，待使用顺序推进后一并退场。
 */
import { Global, Module } from '@nestjs/common'
import { ObservabilityModule } from '../observability/observability.module'
import { pipelineOptionsFromEnv, type PipelineOptions } from './config'
import { createFakeGrader, createFakeImageProcessor, createFakePaperCut } from './providers/fake.provider'
import { createGpuAutoProviders } from './providers/gpu-auto.provider'
import { createVisionGrader } from './providers/vision-llm.provider'
import { AppealWorker } from '../appeals/appeal-worker.service'
import { AppealsService } from '../appeals/appeals.service'
import { FrameAdjustService } from '../frames/frame-adjust.service'
import { RecheckService } from '../frames/recheck.service'
import { ImagesService } from '../grading/images.service'
import { GradingPipelineService } from './pipeline.service'
import { PIPELINE_OPTIONS, STAGE_DEPS } from './pipeline.tokens'
import type { StageDeps } from './pipeline-stages'
import { ReportWorker } from './report-worker.service'


function buildStages(options: PipelineOptions): StageDeps {
  const provider = process.env.GRADING_PROVIDER ?? 'fake'
  if (provider === 'fake') {
    return {
      processor: createFakeImageProcessor(),
      paperCut: createFakePaperCut(),
      grader: createFakeGrader(),
      options,
    }
  }

  const requireEnv = (name: string): string => {
    const value = process.env[name]
    if (!value) throw new Error(`GRADING_PROVIDER=${provider} 需要环境变量 ${name}`)
    return value
  }

  if (provider === 'gpu') {
    const { processor, paperCut, autoConfirm } = createGpuAutoProviders({
      baseUrl: requireEnv('GRADING_GPU_PREVIEW_URL'),
      serviceToken: requireEnv('GRADING_GPU_PREVIEW_TOKEN'),
      timeoutMs: options.providerTimeoutMs,
    })
    return { processor, paperCut, grader: createVisionGrader(visionOptions(options)), autoConfirm, options }
  }

  throw new Error(`不支持的 GRADING_PROVIDER=${provider}（支持 fake / gpu）`)
}

function visionOptions(options: PipelineOptions) {
  const apiKey = process.env.VISION_API_KEY
  if (!apiKey) throw new Error('批改判题需要环境变量 VISION_API_KEY')
  return {
    apiKey,
    // 通用视觉接口：DeepSeek 与火山方舟豆包都走 OpenAI 兼容 /chat/completions，换供应商只改环境变量。
    baseUrl: process.env.VISION_BASE_URL ?? 'https://api.deepseek.com',
    model: process.env.VISION_MODEL ?? 'deepseek-flash',
    timeoutMs: options.providerTimeoutMs,
    pageImageMaxEdge: options.pageImageMaxEdge,
    extraParams: parseExtraParams(process.env.VISION_EXTRA_PARAMS),
  }
}

/** 部署配置里写错的 JSON 要当场报错，不能默默降级成「不传参数」而多烧一次超时。 */
function parseExtraParams(raw: string | undefined): Record<string, unknown> | undefined {
  if (!raw || raw.trim() === '') return undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new Error('VISION_EXTRA_PARAMS 不是合法 JSON')
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('VISION_EXTRA_PARAMS 必须是 JSON 对象')
  }
  return parsed as Record<string, unknown>
}

@Global()
@Module({
  imports: [
    ObservabilityModule,
  ],
  providers: [
    { provide: PIPELINE_OPTIONS, useFactory: () => pipelineOptionsFromEnv() },
    {
      provide: STAGE_DEPS,
      inject: [PIPELINE_OPTIONS],
      useFactory: (options: PipelineOptions) => buildStages(options),
    },
    ImagesService,
    FrameAdjustService,
    AppealsService,
    RecheckService,
    GradingPipelineService,
    ReportWorker,
    AppealWorker,
  ],
  exports: [
    PIPELINE_OPTIONS,
    STAGE_DEPS,
    GradingPipelineService,
    ReportWorker,
    AppealWorker,
    FrameAdjustService,
    AppealsService,
    RecheckService,
  ],
})
export class PipelineModule {}
