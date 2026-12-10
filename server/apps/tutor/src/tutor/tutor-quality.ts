/**
 * 解惑质量代理指标（S32）：从消息表现算讲解失败率、澄清率、回复失败率、会话工具执行率。
 * 纯函数，不碰库；口径只在这里定义一份，报表页只展示不再推算。
 */
import type { TurnBranch, TurnToolOutcome } from './pipeline/turn-trace'

/** 统计需要的消息字段：不取原文，fullSolution 只看有没有。 */
export interface QualityMessageRow {
  messageId: string
  sessionId: string
  role: string
  intent: string | null
  stillStuck: boolean
  hasFullSolution: boolean
  replyState: string
  hasClarificationOptions: boolean
  turnTrace: unknown
  createdAt: Date
}

/** 比例：分母为 0 时 ratio 为 null，页面显示「暂无数据」而不是 0。 */
export interface QualityRate {
  numerator: number
  denominator: number
  ratio: number | null
}

export interface QualityWindow {
  /** QUESTION 引导轮次之后，孩子紧接着点了「还是不会」 */
  explanationFailure: QualityRate
  /** 有决策记录的回应里，用澄清问题或候选卡片代替回答的比例 */
  clarification: QualityRate
  /** 孩子消息里最终落 FAILED 的比例 */
  replyFailure: QualityRate
  /** 模型提议的会话工具里，真正执行出卡的比例 */
  toolExecution: QualityRate
  toolOutcomes: Partial<Record<TurnToolOutcome, number>>
  /** 带决策记录的回应数：S32 上线前的历史消息没有记录 */
  tracedReplies: number
}

export interface TutorQualitySummary {
  total: QualityWindow
  recent: QualityWindow
}

const BRANCHES: TurnBranch[] = ['SAFETY_TEMPLATE', 'TOOL_CARD', 'CLARIFICATION', 'GENERATED']

interface TracedDecision {
  branch: TurnBranch
  toolOutcome: TurnToolOutcome | null
}

/** 落库的决策记录是 Json：认不出就当没有记录，不猜。 */
function readDecision(raw: unknown): TracedDecision | null {
  if (!raw || typeof raw !== 'object') {
    return null
  }
  const trace = raw as { branch?: unknown; tool?: { outcome?: unknown } | null }
  if (typeof trace.branch !== 'string' || !BRANCHES.includes(trace.branch as TurnBranch)) {
    return null
  }
  const outcome = trace.tool?.outcome
  return { branch: trace.branch as TurnBranch, toolOutcome: typeof outcome === 'string' ? outcome as TurnToolOutcome : null }
}

function emptyRate(): QualityRate {
  return { numerator: 0, denominator: 0, ratio: null }
}

function emptyWindow(): QualityWindow {
  return {
    explanationFailure: emptyRate(),
    clarification: emptyRate(),
    replyFailure: emptyRate(),
    toolExecution: emptyRate(),
    toolOutcomes: {},
    tracedReplies: 0,
  }
}

function count(rate: QualityRate, hit: boolean): void {
  rate.denominator += 1
  if (hit) {
    rate.numerator += 1
  }
}

function finish(window: QualityWindow): QualityWindow {
  for (const rate of [window.explanationFailure, window.clarification, window.replyFailure, window.toolExecution]) {
    rate.ratio = rate.denominator === 0 ? null : Number((rate.numerator / rate.denominator).toFixed(4))
  }
  return window
}

/** 同会话里排在 index 之后的第一条孩子消息；没有就是孩子还没接话。 */
function nextChildMessage(rows: QualityMessageRow[], index: number): QualityMessageRow | null {
  for (let cursor = index + 1; cursor < rows.length && rows[cursor]!.sessionId === rows[index]!.sessionId; cursor += 1) {
    if (rows[cursor]!.role === 'CHILD') {
      return rows[cursor]!
    }
  }
  return null
}

function countRow(window: QualityWindow, rows: QualityMessageRow[], index: number): void {
  const row = rows[index]!
  if (row.role === 'CHILD') {
    if (row.replyState === 'COMPLETED' || row.replyState === 'FAILED') {
      count(window.replyFailure, row.replyState === 'FAILED')
    }
    return
  }
  // 引导轮次 = 没带完整解法的题目回应；带了解法的轮次孩子已经拿到答案，再点「还是不会」不算讲解失败
  if (row.intent === 'QUESTION' && !row.hasFullSolution) {
    count(window.explanationFailure, nextChildMessage(rows, index)?.stillStuck === true)
  }
  const decision = readDecision(row.turnTrace)
  if (!decision) {
    return
  }
  window.tracedReplies += 1
  count(window.clarification, decision.branch === 'CLARIFICATION' || row.hasClarificationOptions)
  if (decision.toolOutcome) {
    count(window.toolExecution, decision.toolOutcome === 'EXECUTED')
    window.toolOutcomes[decision.toolOutcome] = (window.toolOutcomes[decision.toolOutcome] ?? 0) + 1
  }
}

/** 全量与 since 之后两个窗口；一对「回应 → 下一条孩子消息」按回应的时间归窗。 */
export function summarizeTutorQuality(rows: QualityMessageRow[], since: Date): TutorQualitySummary {
  // 消息主键是 ULID，同会话内按主键排就是按发生先后
  const ordered = [...rows].sort((left, right) =>
    left.sessionId === right.sessionId
      ? left.messageId.localeCompare(right.messageId)
      : left.sessionId.localeCompare(right.sessionId))
  const total = emptyWindow()
  const recent = emptyWindow()
  for (let index = 0; index < ordered.length; index += 1) {
    countRow(total, ordered, index)
    if (ordered[index]!.createdAt >= since) {
      countRow(recent, ordered, index)
    }
  }
  return { total: finish(total), recent: finish(recent) }
}
