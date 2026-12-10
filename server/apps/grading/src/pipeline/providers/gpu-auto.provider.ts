/**
 * GPU 档供应商装配（`GRADING_PROVIDER=gpu`）：增强与切题复用预览客户端。
 * 候选自动进入判题；健康判据只用于标记可能遗漏，不再阻断日常批改。
 */
import type {
  AutoConfirmStage,
  CutQuestion,
  DetectedBox,
  ImageProcessorPort,
  PaperCutPort,
  PaperCutResult,
  PreprocessResult,
} from '../ports'
import { createGpuPreviewClient, type GpuPreviewOptions } from './gpu-preview.provider'
import { toGpuReviewRegions } from './gpu-preview-regions'

export function createGpuAutoProviders(options: GpuPreviewOptions): {
  processor: ImageProcessorPort
  paperCut: PaperCutPort
  autoConfirm: AutoConfirmStage
} {
  const client = createGpuPreviewClient(options)
  return {
    processor: {
      async preprocess({ image, contentType }): Promise<PreprocessResult> {
        const enhanced = await client.enhance(image, contentType)
        return { image: enhanced.image, contentType: 'image/png', code: 'gpu-enhance', warnings: enhanced.reasons }
      },
    },
    paperCut: {
      async cut({ image, width, height }): Promise<PaperCutResult> {
        const segmented = await client.segment(image, width, height)
        // 候选、告警与降级快照同源：降级时家长看到的候选与判据评估的严格一致。
        const review = toGpuReviewRegions(segmented)
        return {
          cuts: review.questions.map((question) => ({
            label: question.label,
            box: boundingBoxOf(question.regions),
            contentRegions: { regions: question.regions, materials: question.materials },
          })),
          warnings: review.reasons,
          // 切题阶段没有增强告警；降级快照的增强侧提示由 preprocess 告警补入。
          review: { ...review, enhancementReasons: [] },
        }
      },
    },
    autoConfirm: { evaluate: evaluateCutHealth },
  }
}

/**
 * GPU 切题候选的风险判据：非零候选、题号连续、无截断告警。
 * 返回首个风险供报告提示；题量不在此限制，判题按批处理。
 */
export function evaluateCutHealth(
  input: { cuts: CutQuestion[]; warnings: string[] },
): { ok: true } | { ok: false; reason: string } {
  if (input.cuts.length === 0) {
    return { ok: false, reason: '没有检测到任何题目' }
  }
  // 截断类告警是服务端明确标出的内容风险；其余复核提示属常规核对项，不拦自动批改。
  if (input.warnings.some((warning) => warning.includes('截断'))) {
    return { ok: false, reason: '检测到内容可能被截断' }
  }
  const broken = brokenLabelReasonOf(input.cuts.map((cut) => cut.label ?? ''))
  if (broken) {
    return { ok: false, reason: broken }
  }
  return { ok: true }
}

/**
 * 题号连续性：普通题（1、3、4、7(1)）与例题（例1）各自分组，组内必须
 * 从 1 开始逐号递增；解析不出题号的候选视为有风险。
 * 断号可能意味着漏题，报告需提示，但不因此阻断批改。
 */
function brokenLabelReasonOf(labels: string[]): string | null {
  const normalMajors: number[] = []
  const exampleMajors: number[] = []
  for (const label of labels) {
    const major = parseMajorNumber(label)
    if (!major) {
      return `存在无法解析题号的候选（${label || '空'}）`
    }
    const group = major.group === 'normal' ? normalMajors : exampleMajors
    group.push(major.major)
  }
  return firstGapReasonOf(normalMajors) ?? firstGapReasonOf(exampleMajors)
}

/** 「例1」归例题组；「1」「3、4」「7(1)」按开头数字归普通组；其余无法解析。 */
function parseMajorNumber(label: string): { group: 'normal' | 'example'; major: number } | null {
  const example = /^例\s*(\d+)/.exec(label)
  if (example) {
    return { group: 'example', major: Number(example[1]) }
  }
  const normal = /^(?:[（(]\s*)?(\d+)/.exec(label)
  if (normal) {
    return { group: 'normal', major: Number(normal[1]) }
  }
  return null
}

/** 序列必须从 1 开始逐号递增；返回第一个破坏点的说明，连续返回 null。 */
function firstGapReasonOf(majors: number[]): string | null {
  if (majors.length === 0) {
    return null
  }
  const sorted = [...majors].sort((first, second) => first - second)
  for (const [index, major] of sorted.entries()) {
    if (major !== index + 1) {
      return `题号不连续（期望第 ${index + 1} 题，实际出现 ${major}）`
    }
  }
  return null
}

/** 多区域候选的外包围盒：报告展示与坐标重排用的单框口径。 */
function boundingBoxOf(regions: DetectedBox[]): DetectedBox {
  const left = Math.min(...regions.map((region) => region.x))
  const top = Math.min(...regions.map((region) => region.y))
  const right = Math.max(...regions.map((region) => region.x + region.width))
  const bottom = Math.max(...regions.map((region) => region.y + region.height))
  return { x: left, y: top, width: right - left, height: bottom - top }
}
