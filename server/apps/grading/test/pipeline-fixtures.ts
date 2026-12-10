/**
 * 流水线测试夹具：可替换的端口替身与默认参数。
 * 每个用例只改自己关心的那一步，其余走默认，避免测试互相牵连。
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { PipelineOptions } from '../src/pipeline/config'
import type {
  FrameGradeInput,
  FrameGradeResult,
  GradeResponse,
  GradingProviderError as GradingProviderErrorType,
  ImageProcessorPort,
  PaperCutPort,
  VisionGraderPort,
} from '../src/pipeline/ports'
import type { StageDeps } from '../src/pipeline/pipeline-stages'

export const PNG_BYTES = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'page.png'))

/** 测试用参数：把超时压到毫秒级，重试不等待，其余与生产默认一致。
 * 批次并行度钉 1：既有用例对调用顺序有强断言；并行行为由 grading-batches 里
 * 显式开并行度的专项用例覆盖。 */
export const options: PipelineOptions = {
  lowConfidenceThreshold: 0.7,
  providerTimeoutMs: 50,
  maxAttempts: 2,
  retryDelayMs: 1,
  claimTtlMs: 60_000,
  pollIntervalMs: 5,
  batchParallelism: 1,
  pageImageMaxEdge: 2_000,
}

const BOXES = [
  { x: 6, y: 8, width: 88, height: 14 },
  { x: 6, y: 32, width: 88, height: 14 },
  { x: 6, y: 56, width: 88, height: 14 },
  { x: 6, y: 80, width: 88, height: 14 },
]

/** 默认四题：算对、算错、低置信待复核、看不清。 */
const DEFAULT_ANSWERS = [
  { question: '3/4 + 1/4 = ▢', studentAnswer: '1', result: 'CORRECT' as const, confidence: 0.9 },
  { question: '12 × 8 = ▢', studentAnswer: '86', result: 'WRONG' as const, confidence: 0.9 },
  { question: '7/8 - 3/8 = ▢', studentAnswer: '1/2', result: 'WRONG' as const, confidence: 0.5 },
  { question: '5/6 + 1/6 = ▢', studentAnswer: '涂改', result: 'UNDETERMINED' as const, confidence: 0.8 },
]

export function fakeStages(overrides: Partial<StageDeps> = {}): StageDeps {
  return {
    processor: defaultProcessor(),
    paperCut: defaultPaperCut(),
    grader: defaultGrader(),
    options,
    ...overrides,
  }
}

function defaultProcessor(): ImageProcessorPort {
  return {
    async preprocess({ image, contentType }) {
      return { image, contentType, code: 'test-passthrough' }
    },
  }
}

function defaultPaperCut(): PaperCutPort {
  return {
    async cut({ image, contentType }): Promise<PaperCutResult> {
      return { cuts: BOXES.map((box) => ({ box, image, contentType })), warnings: [] }
    },
  }
}

function defaultGrader(): VisionGraderPort {
  return {
    async grade({ subject, frames }): Promise<GradeResponse> {
      const isRecheck = frames.length === 1
      return {
        // 替身固定报数学：测试要可预期，学科识别本身由 vision 单测覆盖。
        subject: subject ?? 'MATH',
        frames: frames.map((frame, index) => {
          const base = DEFAULT_ANSWERS[index % DEFAULT_ANSWERS.length]!
          if (isRecheck && index === 2) {
            // 复核给出更高置信的正确结论，用于验证「取更可信的一次」
            return { ...toResult(frame, base), result: 'CORRECT', confidence: 0.94, explanation: '复核确认' }
          }
          return toResult(frame, base)
        }),
      }
    },
  }
}

function toResult(
  frame: FrameGradeInput,
  base: { question: string; studentAnswer: string; result: FrameGradeResult['result']; confidence: number },
): FrameGradeResult {
  return {
    frameId: frame.frameId,
    question: base.question,
    studentAnswer: base.studentAnswer,
    result: base.result,
    explanation: `解析：${base.question}`,
    // 判错的题带一条分段，供流水线测试断言 explanationItems 落库链路。
    explanationItems:
      base.result === 'WRONG'
        ? [
            {
              label: '第1题',
              question: base.question.replace('▢', '（填空）'),
              studentLine: `${base.question.replace('▢', base.studentAnswer)}`,
              verdict: 'WRONG' as const,
              detail: '计算错误',
            },
          ]
        : undefined,
    // 独立小题：错题本按 INDEPENDENT 拆收；正确题缺省视同 SHARED。
    itemRelation: base.result === 'WRONG' ? ('INDEPENDENT' as const) : undefined,
    errorReason: base.result === 'WRONG' ? '计算错误' : null,
    knowledgePointName: '分数运算',
    confidence: base.confidence,
  }
}

/** 便于测试里构造具体错误类型（与源码同一个类，instanceof 判定才成立）。 */
export type { GradingProviderErrorType }
