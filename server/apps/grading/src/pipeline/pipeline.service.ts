/**
 * 单页批改流水线：矫正增强 → 切题 → 规则重分组 → 逐题判题 → 落库 → 发事件。
 *
 * 职责边界：本服务只编排与判定取舍，供应商细节在各自适配器里，
 * 落库与「领取权」校验在 pipeline-persist.ts，重试与超时在 pipeline-stages.ts。
 * 失败一律落固定安全码，不透传供应商原文（可能含题库或账户信息）。
 */
import { Inject, Injectable } from '@nestjs/common'
import { logger } from '@server/log'
import type { GradingFailureCode } from '@learna/contracts'
import { runWithObservation } from '@server/llm'
import { LlmObservationService } from '../observability/llm-observation.service'
import { providerContext } from './provider-context'
import { newId } from '@server/http'
import { RecheckService } from '../frames/recheck.service'
import { PrismaService } from '../prisma/prisma.module'
import { STORAGE, type StoragePort } from '../storage/storage.port'
import { sniffImageSize } from '../grading/image-validation'
import { processedKey } from '../storage/storage.keys'
import type { PipelineOptions } from './config'
import { PIPELINE_OPTIONS, STAGE_DEPS } from './pipeline.tokens'
import { pickCutIndex, regroupBoxes } from './grouping'
import { missingMajorNumbers } from './segmentation/coverage-gaps'
import { proposeQuestionBands } from './segmentation/band-candidates'
import { cutsFromPlan, type ResolvedCut } from './segmentation/select-cuts'
import { cropQuestionRegions } from './segmentation/crop-regions'
import { withTimeout } from './pipeline-stages'
import { cropFrame } from './image-crop'
import { saveLayoutEvidence } from './segmentation/layout-evidence'
import { persistCompleted, persistFailed, SupersededError, type FrameDraft } from './pipeline-persist'
import { runGrading, runPaperCut, runPreprocess, type StageDeps } from './pipeline-stages'
import { GradingProviderError, type PaperCutResult } from './ports'
import { loadConfirmedGpuPage } from './gpu-confirmed-page'
import { measurePipelineStage } from './pipeline-timing'

/** 单次执行的结局：完成、失败，或被新尝试取代。 */
export type PipelineOutcome = 'COMPLETED' | 'FAILED' | 'SUPERSEDED'

/** 阶段 + 错误类型 → 对外失败码。映射表集中在此，便于口径统一。 */
export function failureCodeFor(stage: string, error: unknown): GradingFailureCode {
  if (!(error instanceof GradingProviderError)) {
    return stage === 'preprocess' ? 'CORRECTION_FAILED' : 'INTERNAL_ERROR'
  }
  // 图本身不可解析与「矫正失败」是两码事：前者要提示重拍，后者是服务端问题。
  if (error.kind === 'REJECTED' && stage === 'preprocess') return 'IMAGE_UNREADABLE'
  // 方向判不出来同样要提示重拍，但提示词不同：不需要换光线，而是把纸摆正。
  if (error.kind === 'ORIENTATION_UNCERTAIN') return 'IMAGE_ORIENTATION_UNCERTAIN'
  if (error.kind === 'TIMEOUT') return 'MODEL_TIMEOUT'
  if (error.kind === 'UNAVAILABLE') return 'MODEL_UNAVAILABLE'
  switch (stage) {
    case 'preprocess':
      return 'CORRECTION_FAILED'
    case 'papercut':
      return 'PAPER_CUT_FAILED'
    default:
      return 'MODEL_OUTPUT_INVALID'
  }
}

/** 发布钩子的入参：报告信息与本次写入的题框快照。 */
export interface PublishInput {
  reportId: string
  childId: string
  subject: string | null
  taskId: string | null
  frames: FrameDraft[]
}

/** 落库失败码需要 stage 一起记账，故把阶段与错误打包传递。 */
interface StageFailure {
  stage: 'PREPROCESS' | 'PAPERCUT' | 'GRADE' | 'PERSIST'
  error: unknown
}

@Injectable()
export class GradingPipelineService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(STORAGE) private readonly storage: StoragePort,
    @Inject(STAGE_DEPS) private readonly stages: StageDeps,
    @Inject(PIPELINE_OPTIONS) private readonly options: PipelineOptions,
    private readonly recheck: RecheckService,
    // 单测不注入时观测旁路原样跳过
    private readonly observation?: LlmObservationService,
  ) {}

  /** 处理一份已领取的报告。调用方保证 claimOwner/attemptNo 与库里一致。 */
  async process(
    input: { reportId: string; childId: string; owner: string; attemptNo: number },
    hooks: { publish: (input: PublishInput) => Promise<void> },
  ): Promise<PipelineOutcome> {
    return providerContext.run({ reportId: input.reportId, attemptNo: input.attemptNo }, () =>
      // S19 P0：一次批改内所有供应商调用共用同一观测上下文（用报告 id 关联）
      measurePipelineStage('claim-processing', () =>
        runWithObservation(
          { sink: this.observation ?? { save: async () => undefined }, traceId: `grading:${input.reportId}` },
          () => this.processClaim(input, hooks),
        ),
      ))
  }

  private async processClaim(
    input: { reportId: string; childId: string; owner: string; attemptNo: number },
    hooks: { publish: (input: PublishInput) => Promise<void> },
  ): Promise<PipelineOutcome> {
    const report = await this.prisma.gradingReport.findUnique({
      where: { id: input.reportId },
      include: { image: true },
    })
    if (!report) return 'SUPERSEDED'
    // 调框后的重检只重判这一题：不重跑切题，也不动其他题。
    if (report.recheckFrameId) return this.recheck.run(input, hooks)

    let stage: StageFailure['stage'] = 'PREPROCESS'
    try {
      if ((report.gpuPreviewId === null) !== (report.confirmedGpuQuestions === null)) {
        throw new GradingProviderError('BAD_RESPONSE', 'gpu-preview', '确认预览和题框快照不完整')
      }
      const confirmed = report.gpuPreviewId ? await loadConfirmedGpuPage(this.prisma, this.storage, {
        previewId: report.gpuPreviewId, childId: input.childId, imageId: report.imageId,
        questions: report.confirmedGpuQuestions,
      }) : null
      let processed: Awaited<ReturnType<typeof runPreprocess>>
      if (confirmed) {
        logger.info('[grading-timing]', JSON.stringify({
          reportId: input.reportId, attemptNo: input.attemptNo, stage: 'preprocess', outcome: 'skipped', elapsedMs: null,
        }))
        processed = confirmed.processed
      } else {
        const original = await this.storage.read(report.image.storageKey)
        processed = await measurePipelineStage('preprocess', () =>
          runPreprocess(this.stages, { image: original.content, contentType: original.contentType }))
      }

      // 切题供应商返回像素坐标，必须要页面尺寸才能换算成百分比。
      // 嗅不出来说明这张图无法用于批改：归到预处理阶段，落 IMAGE_UNREADABLE 提示重拍。
      const size = sniffImageSize(processed.image)
      if (!size) throw new GradingProviderError('REJECTED', 'preprocess', '处理图无法解析尺寸')

      stage = 'PAPERCUT'
      // 每次执行生成不可覆盖的新文件，避免重跑使用新字节切题却展示旧文件。
      const processedStorageKey = confirmed?.storageKey ?? this.storage.keyForWrite(processedKey(
        input.childId, `${input.reportId}-${newId()}`, processed.contentType,
      ))
      if (!confirmed) {
        await this.storage.put(processedStorageKey, processed.image, processed.contentType)
      }

      // 切题的页级告警与降级快照候选随结果一起保留，供健康判据与降级使用。
      const papercut: PaperCutResult = confirmed
        ? { cuts: confirmed.cuts, warnings: [] }
        : await measurePipelineStage('papercut', () => runPaperCut(this.stages, {
          image: processed.image,
          contentType: size.contentType,
          width: size.width,
          height: size.height,
        }))
      if (confirmed) {
        logger.info('[grading-timing]', JSON.stringify({
          reportId: input.reportId, attemptNo: input.attemptNo, stage: 'papercut', outcome: 'skipped', elapsedMs: null,
        }))
      }
      const cuts = papercut.cuts
      if (!confirmed) {
        await saveLayoutEvidence(this.storage, processedStorageKey, cuts)
      }
      const missingNumbers = missingMajorNumbers(cuts)
      // 风险不再阻断自动批改；无候选仍不能生成空报告。
      if (cuts.length === 0) {
        throw new GradingProviderError('REJECTED', 'papercut', '没有检测到任何题目')
      }
      const verdict = this.stages.autoConfirm && !confirmed
        ? this.stages.autoConfirm.evaluate({ cuts, warnings: papercut.warnings })
        : { ok: true as const }
      const possibleMissingQuestions = missingNumbers.length > 0 || !verdict.ok ||
        (papercut.review?.unassigned.length ?? 0) > 0 ||
        papercut.warnings.some((warning) => warning.includes('截断'))
      let resolvedCuts: ResolvedCut[] = cuts
      if (this.stages.layout && cuts.some((cut) => cut.observation) && proposeQuestionBands(cuts).length > 0) {
        const plan = await withTimeout(
          () => this.stages.layout!.plan(processed, cuts), this.options.providerTimeoutMs, 'layout',
        )
        await this.storage.put(`${processedStorageKey}.plan.json`, Buffer.from(JSON.stringify(plan)), 'application/json')
        resolvedCuts = cutsFromPlan(plan, processed)
      }
      const planned = resolvedCuts.some((cut) => cut.contentRegions)
      const boxes = planned ? resolvedCuts.map((cut) => cut.box) : regroupBoxes(resolvedCuts.map((cut) => cut.box))
      if (!boxes || boxes.length === 0) {
        throw new GradingProviderError('REJECTED', 'papercut', '没有检测到任何题目')
      }
      stage = 'GRADE'
      const frameInputs = await measurePipelineStage('crop', () => Promise.all(boxes.map(async (box, index) => {
        const cut = resolvedCuts[planned ? index : pickCutIndex(box, resolvedCuts)]
        const contentRegions = cut?.contentRegions
        const cropped = contentRegions
          ? await cropQuestionRegions(processed.image, contentRegions)
          : await cropFrame(processed.image, box)
        return {
          frameId: newId(), box, contentRegions,
          crop: cropped ?? { image: cut?.image ?? processed.image, contentType: cut?.contentType ?? processed.contentType },
          region: cropped ? undefined : box,
        }
      })))

      const graded = await measurePipelineStage('grade', () => runGrading(this.stages, {
        subject: report.subject,
        frames: frameInputs.map(({ frameId, crop, region }) => ({ frameId, crop, region })),
        page: { image: processed.image, contentType: processed.contentType },
      }))

      stage = 'PERSIST'
      const frames: FrameDraft[] = frameInputs.map((frame, index) => ({
        box: frame.box,
        contentRegions: frame.contentRegions,
        graded: graded.frames[index]!,
      }))
      // 学科以模型识别结果为准；识别不出来时退回建单时给的值（可能也是 null）。
      const subject = graded.subject ?? report.subject

      const count = await measurePipelineStage('persist', () => persistCompleted(this.prisma, {
        reportId: input.reportId,
        childId: input.childId,
        owner: input.owner,
        attemptNo: input.attemptNo,
        processedStorageKey,
        preprocessingCode: processed.code,
        subject,
        possibleMissingQuestions,
        gpuSnapshot: !confirmed && papercut.review ? {
          imageId: report.imageId,
          width: size.width,
          height: size.height,
          review: papercut.review,
          enhancementWarnings: processed.warnings ?? [],
          cutWarnings: papercut.warnings,
        } : undefined,
        frames,
      }))

      // 事件在事务提交后发：事件先行会导致下游查到还没写完的报告。
      try {
        await hooks.publish({
          reportId: input.reportId,
          childId: input.childId,
          subject,
          taskId: report.taskId,
          frames,
        })
      } catch (error) {
        // 事件发不出去不影响报告本身可用，记日志由上层处理，不回滚已提交的报告。
        logger.error('[grading] photo-graded 事件发布失败', input.reportId, error)
      }
      // 走到这里说明事务已提交；count 只用于日志，不影响结论。
      logger.info(`[grading] 报告完成 ${input.reportId}，题数 ${count}`)
      return 'COMPLETED'
    } catch (error) {
      if (error instanceof SupersededError) {
        // 事务已回滚，记账要另起一条：否则这条执行会永远停在 RUNNING。
        await this.prisma.gradingAttempt.updateMany({
          where: { reportId: input.reportId, attemptNo: input.attemptNo, status: 'RUNNING' },
          data: { status: 'SUPERSEDED', finishedAt: new Date() },
        })
        return 'SUPERSEDED'
      }
      const code = failureCodeFor(stage.toLowerCase(), error)
      logger.info('[grading] 报告阶段失败', JSON.stringify({
        reportId: input.reportId, attemptNo: input.attemptNo, stage, code,
        kind: error instanceof GradingProviderError ? error.kind : 'INTERNAL',
      }))
      const applied = await measurePipelineStage('persist-failed', () => persistFailed(this.prisma, {
        reportId: input.reportId,
        owner: input.owner,
        attemptNo: input.attemptNo,
        failureCode: code,
        stage,
        errorCode: error instanceof GradingProviderError ? error.kind : 'INTERNAL',
        detail: error instanceof Error ? error.message.slice(0, 500) : String(error).slice(0, 500),
      }))
      return applied ? 'FAILED' : 'SUPERSEDED'
    }
  }

}
