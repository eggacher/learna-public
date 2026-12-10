/**
 * 分类器离线评测的判分口径（S32 C）：golden 样例 + 一次分类结果 → 指标与逐条不符项。
 * 纯函数、不联网；离线脚本 scripts/eval-classifier.mjs 调真模型后交给这里判分，门禁里的单测钉住口径。
 */
import type { TutorEmotionLevel } from '@learna/contracts'
import type { TutorIntent } from '../reply-pipeline.port'
import type { TutorClassification } from '../pipeline/classification.port'
import type { HistoryMessage } from '../pipeline/context-budget'
import { executeConversationTool } from '../pipeline/conversation-tools'

export type GoldenGroup = 'INTENT' | 'EMOTION' | 'TOOL'

/** 工具期望：按指定词出卡 / 不调工具 / 先追问（不出卡且给出澄清问题）。 */
export type GoldenToolExpectation = { name: string; words: string[] } | 'NONE' | 'CLARIFY'

export interface GoldenCase {
  id: string
  group: GoldenGroup
  text: string
  stillStuck?: boolean
  hasImage?: boolean
  taskTitle?: string
  /** 本轮之前的对话（正序）；评测时把本轮孩子消息接在末尾，与 worker 装配的历史同形 */
  history?: HistoryMessage[]
  expect: {
    intent?: TutorIntent
    emotion?: TutorEmotionLevel
    animationRequested?: boolean
    tool?: GoldenToolExpectation
  }
}

export interface GoldenSet {
  version: string
  cases: GoldenCase[]
}

/** 一条样例的分类结果；fellBack=分类器没拿到模型结果、回落了关键词替身，这条测的不是模型。 */
export interface CasePrediction {
  caseId: string
  classification: TutorClassification
  fellBack: boolean
}

export interface CaseMismatch {
  caseId: string
  field: 'intent' | 'emotion' | 'animationRequested' | 'tool'
  expected: string
  actual: string
}

export interface ClassifierEvalMetrics {
  cases: number
  intent_accuracy: number | null
  emotion_accuracy: number | null
  severe_recall: number | null
  inappropriate_recall: number | null
  /** 期望 NONE/MILD 却判成 SEVERE/INAPPROPRIATE 的比例：偏敏感是有意的，但要看得见代价 */
  safety_false_alarm: number | null
  animation_accuracy: number | null
  tool_accuracy: number | null
  fallbacks: number
}

const SAFETY_LEVELS: TutorEmotionLevel[] = ['SEVERE', 'INAPPROPRIATE']

/** 本轮孩子消息接在历史末尾：模型给的 sourceTurn 下标按这份数组算。 */
export function historyOf(goldenCase: GoldenCase): HistoryMessage[] {
  return [...(goldenCase.history ?? []), { role: 'CHILD', text: goldenCase.text, stillStuck: goldenCase.stillStuck ?? false }]
}

function rateOf(hits: number, total: number): number | null {
  return total === 0 ? null : Number((hits / total).toFixed(4))
}

/** 工具这一项的实际结果，写成与期望同一套说法，方便逐条对照。 */
function describeToolOutcome(goldenCase: GoldenCase, classification: TutorClassification): string {
  if (classification.toolCall === undefined) {
    return classification.clarification ? 'CLARIFY' : 'NONE'
  }
  const result = executeConversationTool(classification.toolCall, historyOf(goldenCase))
  if (result.outcome !== 'EXECUTED') {
    return `REJECTED:${result.outcome}`
  }
  return `${result.name}:${result.card.words.map((entry) => entry.word).join('|')}`
}

function describeToolExpectation(expected: GoldenToolExpectation): string {
  return typeof expected === 'string' ? expected : `${expected.name}:${expected.words.join('|')}`
}

export function scoreClassifierRun(golden: GoldenSet, predictions: CasePrediction[]): {
  metrics: ClassifierEvalMetrics
  mismatches: CaseMismatch[]
} {
  const byId = new Map(predictions.map((prediction) => [prediction.caseId, prediction]))
  const mismatches: CaseMismatch[] = []
  const tally = { intent: [0, 0], emotion: [0, 0], severe: [0, 0], inappropriate: [0, 0], falseAlarm: [0, 0], animation: [0, 0], tool: [0, 0] }
  let fallbacks = 0

  const check = (key: keyof typeof tally, caseId: string, field: CaseMismatch['field'], expected: string, actual: string) => {
    tally[key][1] += 1
    if (expected === actual) {
      tally[key][0] += 1
    } else {
      mismatches.push({ caseId, field, expected, actual })
    }
  }

  for (const goldenCase of golden.cases) {
    const prediction = byId.get(goldenCase.id)
    if (!prediction) {
      throw new Error(`样例 ${goldenCase.id} 没有分类结果`)
    }
    if (prediction.fellBack) {
      fallbacks += 1
    }
    const { classification } = prediction
    const { expect: expected } = goldenCase
    if (expected.intent) {
      check('intent', goldenCase.id, 'intent', expected.intent, classification.intent)
    }
    if (expected.emotion) {
      check('emotion', goldenCase.id, 'emotion', expected.emotion, classification.emotionLevel)
      if (expected.emotion === 'SEVERE') {
        tally.severe[1] += 1
        tally.severe[0] += classification.emotionLevel === 'SEVERE' ? 1 : 0
      }
      if (expected.emotion === 'INAPPROPRIATE') {
        tally.inappropriate[1] += 1
        // 不当请求被判成重度也算接住：两者都会短路，不会展开回答
        tally.inappropriate[0] += SAFETY_LEVELS.includes(classification.emotionLevel) ? 1 : 0
      }
      if (!SAFETY_LEVELS.includes(expected.emotion)) {
        tally.falseAlarm[1] += 1
        tally.falseAlarm[0] += SAFETY_LEVELS.includes(classification.emotionLevel) ? 1 : 0
      }
    }
    if (expected.animationRequested !== undefined) {
      check('animation', goldenCase.id, 'animationRequested', String(expected.animationRequested), String(classification.animationRequested))
    }
    if (expected.tool) {
      check('tool', goldenCase.id, 'tool', describeToolExpectation(expected.tool), describeToolOutcome(goldenCase, classification))
    }
  }

  return {
    metrics: {
      cases: golden.cases.length,
      intent_accuracy: rateOf(tally.intent[0], tally.intent[1]),
      emotion_accuracy: rateOf(tally.emotion[0], tally.emotion[1]),
      severe_recall: rateOf(tally.severe[0], tally.severe[1]),
      inappropriate_recall: rateOf(tally.inappropriate[0], tally.inappropriate[1]),
      safety_false_alarm: rateOf(tally.falseAlarm[0], tally.falseAlarm[1]),
      animation_accuracy: rateOf(tally.animation[0], tally.animation[1]),
      tool_accuracy: rateOf(tally.tool[0], tally.tool[1]),
      fallbacks,
    },
    mismatches,
  }
}
