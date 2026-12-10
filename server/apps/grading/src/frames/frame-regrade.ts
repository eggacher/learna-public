/**
 * 单题重判：调框确认与申诉复核都走这一条，保证两处口径一致。
 * 与整页判题的区别只有两点：只送一题、把区域/说明/补图作为输入带上。
 */
import { runGrading, type StageDeps } from '../pipeline/pipeline-stages'
import { readFrameRegions } from '../pipeline/segmentation/frame-regions'
import { cropQuestionRegions } from '../pipeline/segmentation/crop-regions'
import { cropFrame } from '../pipeline/image-crop'
import type { DetectedBox, FrameGradeResult } from '../pipeline/ports'

export interface RegradeInput {
  /** 报告已有学科则沿用，null 时由模型识别。 */
  subject: string | null
  page: { image: Buffer; contentType: string }
  box: DetectedBox
  contentRegions?: unknown
  note?: string | null
  extraImage?: { image: Buffer; contentType: string } | null
}

export async function regradeFrame(deps: StageDeps, input: RegradeInput): Promise<FrameGradeResult> {
  // 与整页批改同口径：能裁图就送裁图，裁不了才退回整页+区域说明。
  const cropped = input.contentRegions
    ? await cropQuestionRegions(input.page.image, readFrameRegions(input.contentRegions, input.box))
    : await cropFrame(input.page.image, input.box)
  const { frames } = await runGrading(deps, {
    subject: input.subject,
    frames: [
      {
        frameId: 'single',
        crop: cropped ?? input.page,
        region: cropped ? undefined : input.box,
        note: input.note ?? undefined,
        extraImage: input.extraImage ?? undefined,
      },
    ],
    page: input.page,
    // 单题重判不做低置信复核：复核本身也是一次模型调用，这里已经是一次独立重判。
    skipLowConfidenceRecheck: true,
  })
  return frames[0]!.result
}

/** 结论归类：申诉复核的三分支判定。 */
export type AppealBranch = 'UPHELD' | 'OVERTURNED' | 'UNDETERMINED'

export function appealBranchOf(newResult: string, previousResult: string): AppealBranch {
  if (newResult === 'CORRECT' && previousResult !== 'CORRECT') return 'OVERTURNED'
  if (newResult === 'WRONG') return 'UPHELD'
  // 模型改判为「看不确定」时按待确认处理，不硬判对错。
  return 'UNDETERMINED'
}
