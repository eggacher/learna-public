/**
 * 受控替身（`GRADING_PROVIDER=fake`）：把整条流水线跑通，不产生任何费用。
 *
 * 为什么需要它：百度切题与视觉判题都要真实凭据，P 小步的条款核对与打样尚未关闭，
 * 不能为了跑通链路就先配生产密钥。替身让 A–D 的接线、失败分支与前端都能在本地验证，
 * 但它给出的题目与判定是**合成数据**，不能当作批改质量证据。
 *
 * 输出与题序严格对应，便于断言：第 1 题算对、第 2 题算错、
 * 第 3 题首轮低置信（触发复核）、第 4 题作答看不清（保持待确认）。
 */
import { extractExpression, recalcVerdict } from '../math-recalc'
import type {
  CutQuestion,
  DetectedBox,
  FrameGradeInput,
  FrameGradeResult,
  GradeResponse,
  ImageProcessorPort,
  PaperCutPort,
  PaperCutResult,
  PreprocessResult,
  VisionGraderPort,
} from '../ports'
import { GradingProviderError } from '../ports'

/** 一页合成 4 道题，纵向留出间距，避免被「同一题续行」规则合并。 */
const FAKE_BOXES: DetectedBox[] = [
  { x: 6, y: 8, width: 88, height: 14 },
  { x: 6, y: 32, width: 88, height: 14 },
  { x: 6, y: 56, width: 88, height: 14 },
  { x: 6, y: 80, width: 88, height: 14 },
]

const FAKE_QUESTIONS = [
  { question: '3/4 + 1/4 = ▢', studentAnswer: '1' },
  { question: '12 × 8 = ▢', studentAnswer: '86' },
  { question: '7/8 - 3/8 = ▢', studentAnswer: '1/2' },
  { question: '5/6 + 1/6 = ▢', studentAnswer: '（涂改无法辨认）' },
]

/** 故障注入：手动联调时验证失败分支用，测试里用内存替身而不是这个开关。 */
function injectedFault(): GradingProviderError | null {
  switch (process.env.GRADING_FAKE_FAULT) {
    case 'timeout':
      return new GradingProviderError('TIMEOUT', 'fake', '注入的超时故障')
    case 'bad_response':
      return new GradingProviderError('BAD_RESPONSE', 'fake', '注入的格式错误')
    case 'rejected':
      return new GradingProviderError('REJECTED', 'fake', '注入的供应商拒答')
    default:
      return null
  }
}

export function createFakeImageProcessor(): ImageProcessorPort {
  return {
    async preprocess({ image, contentType }): Promise<PreprocessResult> {
      const fault = injectedFault()
      if (fault) throw fault
      // 不做任何真实矫正：原图原样返回，说明码标注为替身。
      return { image, contentType, code: 'fake-passthrough' }
    },
  }
}

export function createFakePaperCut(): PaperCutPort {
  return {
    async cut({ image, contentType }): Promise<PaperCutResult> {
      const fault = injectedFault()
      if (fault) throw fault
      // 题图直接用整页字节：替身不裁图，避免为了跑通再引入图像库。
      return { cuts: FAKE_BOXES.map((box) => ({ box, image, contentType })), warnings: [] }
    },
  }
}

export function createFakeGrader(): VisionGraderPort {
  // 复核是单帧调用，模型侧看不到原本的题序；替身按 frameId 记住首轮题号，
  // 否则复核会把第 3 题当成第 1 题，产出前后不一致的假报告。
  const indexByFrame = new Map<string, number>()
  return {
    async grade({ subject, frames }): Promise<GradeResponse> {
      const fault = injectedFault()
      if (fault) throw fault
      // 单帧调用 = 低置信复核：返回更高置信的正确结果。
      const isRecheck = frames.length === 1
      return {
        // 替身按调用方给的学科原样带回；没给就固定报数学（测试要可预期）。
        subject: subject ?? 'MATH',
        frames: frames.map((frame, position) => {
          if (!isRecheck && !indexByFrame.has(frame.frameId)) indexByFrame.set(frame.frameId, position)
          const index = indexByFrame.get(frame.frameId) ?? position
          return toFakeResult(frame, index, isRecheck)
        }),
      }
    },
  }
}

function toFakeResult(frame: FrameGradeInput, index: number, isRecheck: boolean): FrameGradeResult {
  const item = FAKE_QUESTIONS[index % FAKE_QUESTIONS.length]!
  const base = {
    frameId: frame.frameId,
    question: item.question,
    studentAnswer: item.studentAnswer,
    explanation: `解析：按 ${item.question} 计算，正确答案见步骤。`,
    errorReason: null as string | null,
    knowledgePointName: '分数加减法',
  }

  if (index === 3) {
    // 作答不可辨认：即使复核也保持待确认，说明缺什么。
    return {
      ...base,
      result: 'UNDETERMINED',
      confidence: isRecheck ? 0.4 : 0.75,
      errorReason: '作答被涂改，无法辨认',
      explanation: '这题孩子的作答看不清，请重拍或单独说明。',
    }
  }

  const recalc = recalcVerdict(item.question, item.studentAnswer)
  const result = recalc ?? 'UNDETERMINED'

  if (index === 2 && !isRecheck) {
    // 首轮低置信：触发流水线的复核分支。
    return { ...base, result: 'UNDETERMINED', confidence: 0.5, errorReason: null }
  }

  return {
    ...base,
    result,
    confidence: isRecheck ? 0.94 : 0.9,
    errorReason: result === 'WRONG' ? '分数加减法计算错误' : null,
    explanation: result === 'WRONG' ? `解析：${item.question} 的正确结果是 1/2。` : base.explanation,
    // 判错的题给一条分段，让集成测试能断言 explanationItems 的落库与返回链路。
    explanationItems:
      result === 'WRONG'
        ? [
            {
              label: '第1题',
              question: item.question.replace('▢', '（填空）'),
              studentLine: `${item.question.replace('▢', item.studentAnswer)}`,
              verdict: 'WRONG' as const,
              detail: '替身讲解：这一小题判定为需订正。',
            },
          ]
        : undefined,
    // 独立小题，供错题本拆收链路测试；其余替身题不给，覆盖缺省 SHARED。
    itemRelation: result === 'WRONG' ? ('INDEPENDENT' as const) : undefined,
  }
}

/** 替身模式下用于校验「题目里确实有算式」的辅助导出，测试可直接复用。 */
export const fakeExpressionOf = (question: string): string | null => extractExpression(question)
