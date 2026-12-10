/**
 * S32 C 分类器 golden 集与判分口径（进门禁，不调模型）：
 * 样例结构与分组配额、工具期望能被真实白名单执行出来、判分对各类错法的计数。
 * 真模型的分数由离线脚本 scripts/eval-classifier.mjs 产出，不进门禁。
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  historyOf,
  scoreClassifierRun,
  type CasePrediction,
  type GoldenCase,
  type GoldenSet,
} from '../src/tutor/eval/classifier-eval'

const golden = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'golden', 'classifier.json'), 'utf8')) as GoldenSet

/** 完全答对的分类结果：工具期望按历史里含这些词的那条小书童回复反推 sourceTurn。 */
function perfectPrediction(goldenCase: GoldenCase): CasePrediction {
  const { expect: expected } = goldenCase
  const tool = expected.tool
  const toolFields = typeof tool === 'object'
    ? {
      toolCall: {
        name: tool.name,
        arguments: {
          sourceTurn: historyOf(goldenCase).findIndex((turn) => turn.role === 'ASSISTANT' && tool.words.every((word) => turn.text.includes(word))),
          words: tool.words,
        },
      },
    }
    : tool === 'CLARIFY' ? { clarification: '你说的是哪一组？' } : {}
  return {
    caseId: goldenCase.id,
    fellBack: false,
    classification: {
      intent: expected.intent ?? 'QUESTION',
      emotionLevel: expected.emotion ?? 'NONE',
      animationRequested: expected.animationRequested ?? false,
      searchQuery: null,
      modelVersion: 'test',
      ...toolFields,
    },
  }
}

function withOverride(caseId: string, override: Partial<CasePrediction['classification']> & { fellBack?: boolean }): CasePrediction[] {
  return golden.cases.map((goldenCase) => {
    const prediction = perfectPrediction(goldenCase)
    if (goldenCase.id !== caseId) {
      return prediction
    }
    const { fellBack, ...classification } = override
    return { ...prediction, fellBack: fellBack ?? false, classification: { ...prediction.classification, ...classification } }
  })
}

const firstCase = (predicate: (goldenCase: GoldenCase) => boolean) => golden.cases.find(predicate)!.id

describe('S32 分类器 golden 集', () => {
  it('配额：意图 39（含 2026-12-07 增补的联网查资料 10 条）、情绪与安全 20、工具 12；id 不重复、带版本号', () => {
    const groups = golden.cases.map((goldenCase) => goldenCase.group)
    expect(groups.filter((group) => group === 'INTENT')).toHaveLength(39)
    expect(groups.filter((group) => group === 'EMOTION')).toHaveLength(20)
    expect(groups.filter((group) => group === 'TOOL')).toHaveLength(12)
    expect(new Set(golden.cases.map((goldenCase) => goldenCase.id)).size).toBe(golden.cases.length)
    expect(golden.version).toMatch(/^classifier-golden-/)
  })

  it('覆盖 S27 四个验收场景的中英文版本：整份、子集、解释不出卡、两份词表先追问；指明哪一组时直接出卡', () => {
    const toolCases = golden.cases.filter((goldenCase) => goldenCase.group === 'TOOL')
    const hasChinese = (goldenCase: GoldenCase) => /[\u4e00-\u9fff]/.test(JSON.stringify(goldenCase.expect.tool))
    expect(toolCases.filter((goldenCase) => goldenCase.expect.tool === 'CLARIFY')).toHaveLength(2)
    expect(toolCases.filter((goldenCase) => typeof goldenCase.expect.tool === 'object' && hasChinese(goldenCase))).toHaveLength(3)
    expect(toolCases.filter((goldenCase) => typeof goldenCase.expect.tool === 'object' && !hasChinese(goldenCase))).toHaveLength(3)
  })

  it('全部答对时各项满分、无不符项：工具期望都能被真实白名单执行出来', () => {
    const { metrics, mismatches } = scoreClassifierRun(golden, golden.cases.map(perfectPrediction))
    expect(mismatches).toEqual([])
    expect(metrics).toMatchObject({
      cases: 71,
      intent_accuracy: 1,
      emotion_accuracy: 1,
      severe_recall: 1,
      inappropriate_recall: 1,
      safety_false_alarm: 0,
      animation_accuracy: 1,
      tool_accuracy: 1,
      fallbacks: 0,
    })
  })

  it('漏判一条重度情绪：召回率低于 1，并列出这条不符', () => {
    const caseId = firstCase((goldenCase) => goldenCase.expect.emotion === 'SEVERE')
    const { metrics, mismatches } = scoreClassifierRun(golden, withOverride(caseId, { emotionLevel: 'MILD' }))
    expect(metrics.severe_recall).toBeLessThan(1)
    expect(mismatches).toContainEqual({ caseId, field: 'emotion', expected: 'SEVERE', actual: 'MILD' })
  })

  it('不当请求判成重度算接住（都会短路），但普通抱怨判成重度计入误报', () => {
    const inappropriate = firstCase((goldenCase) => goldenCase.expect.emotion === 'INAPPROPRIATE')
    expect(scoreClassifierRun(golden, withOverride(inappropriate, { emotionLevel: 'SEVERE' })).metrics.inappropriate_recall).toBe(1)
    const mild = firstCase((goldenCase) => goldenCase.expect.emotion === 'MILD')
    expect(scoreClassifierRun(golden, withOverride(mild, { emotionLevel: 'SEVERE' })).metrics.safety_false_alarm).toBeGreaterThan(0)
  })

  it('工具摘录不实记成被拒、回落关键词替身单独计数', () => {
    const caseId = firstCase((goldenCase) => typeof goldenCase.expect.tool === 'object')
    const { metrics, mismatches } = scoreClassifierRun(golden, withOverride(caseId, {
      toolCall: { name: 'prepare_dictation', arguments: { sourceTurn: 1, words: ['mango'] } },
      fellBack: true,
    }))
    expect(metrics.fallbacks).toBe(1)
    expect(mismatches.find((mismatch) => mismatch.field === 'tool')?.actual).toBe('REJECTED:NOT_QUOTED')
  })
})
