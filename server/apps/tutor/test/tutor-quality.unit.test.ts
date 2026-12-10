/** S32 解惑质量代理指标的口径：讲解失败、澄清、回复失败、会话工具执行率，以及「没数据」不报 0。 */
import { describe, expect, it } from 'vitest'
import { summarizeTutorQuality, type QualityMessageRow } from '../src/tutor/tutor-quality'

const OLD = new Date('2026-10-01T00:00:00Z')
const NEW = new Date('2026-12-05T00:00:00Z')
const SINCE = new Date('2026-11-06T00:00:00Z')

let sequence = 0
function row(overrides: Partial<QualityMessageRow>): QualityMessageRow {
  sequence += 1
  return {
    messageId: `01M${String(sequence).padStart(6, '0')}`,
    sessionId: 'ses_a',
    role: 'CHILD',
    intent: null,
    stillStuck: false,
    hasFullSolution: false,
    replyState: 'COMPLETED',
    hasClarificationOptions: false,
    turnTrace: null,
    createdAt: NEW,
    ...overrides,
  }
}

function reply(overrides: Partial<QualityMessageRow> = {}): QualityMessageRow {
  return row({ role: 'ASSISTANT', intent: 'QUESTION', ...overrides })
}

const traced = (branch: string, tool: { name: string; outcome: string } | null = null) => ({
  branch, tool, evidence: { dictation: null, retrieval: null, materials: null, webSearch: null }, photoProbe: 'SKIPPED', lesson: false,
})

describe('S32 解惑质量代理指标', () => {
  it('讲解失败率：引导回应后紧接着点「还是不会」才算；带完整解法的回应不进分母', () => {
    const rows = [
      row({}), reply(), row({ stillStuck: true }), reply({ hasFullSolution: true }),
      row({}), reply(), row({}),
      row({ sessionId: 'ses_b' }), reply({ sessionId: 'ses_b' }),
    ]
    const { total } = summarizeTutorQuality(rows, SINCE)
    expect(total.explanationFailure).toEqual({ numerator: 1, denominator: 3, ratio: 0.3333 })
  })

  it('下一条孩子消息在别的会话里不算这次回应的后续', () => {
    const rows = [row({ sessionId: 'ses_a' }), reply({ sessionId: 'ses_a' }), row({ sessionId: 'ses_b', stillStuck: true })]
    expect(summarizeTutorQuality(rows, SINCE).total.explanationFailure.numerator).toBe(0)
  })

  it('回复失败率只数已到终态的孩子消息', () => {
    const rows = [row({ replyState: 'FAILED' }), row({}), row({ replyState: 'PROCESSING' })]
    expect(summarizeTutorQuality(rows, SINCE).total.replyFailure).toEqual({ numerator: 1, denominator: 2, ratio: 0.5 })
  })

  it('澄清率与工具执行率只看带决策记录的回应；候选卡片也算澄清', () => {
    const rows = [
      reply({ intent: 'DICTATION', turnTrace: traced('TOOL_CARD', { name: 'prepare_dictation', outcome: 'EXECUTED' }) }),
      reply({ intent: 'DICTATION', turnTrace: traced('GENERATED', { name: 'prepare_dictation', outcome: 'NOT_QUOTED' }) }),
      reply({ intent: 'DICTATION', turnTrace: traced('CLARIFICATION') }),
      reply({ intent: 'MISTAKE_REVIEW', hasClarificationOptions: true, turnTrace: traced('GENERATED') }),
      reply({ intent: 'MISTAKE_REVIEW', hasClarificationOptions: true }),
      reply({ intent: 'SMALL_TALK', turnTrace: { branch: '乱写' } }),
    ]
    const { total } = summarizeTutorQuality(rows, SINCE)
    expect(total.tracedReplies).toBe(4)
    expect(total.clarification).toEqual({ numerator: 2, denominator: 4, ratio: 0.5 })
    expect(total.toolExecution).toEqual({ numerator: 1, denominator: 2, ratio: 0.5 })
    expect(total.toolOutcomes).toEqual({ EXECUTED: 1, NOT_QUOTED: 1 })
  })

  it('近期窗口按回应时间归窗；没有样本时比例为 null 而不是 0', () => {
    const rows = [row({ createdAt: OLD, replyState: 'FAILED' }), reply({ createdAt: OLD }), row({ createdAt: NEW, stillStuck: true, replyState: 'PROCESSING' })]
    const { total, recent } = summarizeTutorQuality(rows, SINCE)
    expect(total.explanationFailure.ratio).toBe(1)
    expect(recent.explanationFailure).toEqual({ numerator: 0, denominator: 0, ratio: null })
    expect(recent.replyFailure.ratio).toBeNull()
    expect(summarizeTutorQuality([], SINCE).total.toolExecution.ratio).toBeNull()
  })
})
