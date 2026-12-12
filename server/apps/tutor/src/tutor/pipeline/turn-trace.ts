/**
 * 每轮决策记录（S32）：流水线这一轮走了哪条路、会话工具结果如何、各类取证落在什么状态。
 * 只存固定枚举，不存孩子原话、词条或图片——它会进报表页与指标标签，那里不能出现原文。
 */
import type { ConversationToolResult, ConversationToolRejection } from './conversation-tools'
import { conversationToolNameOf } from './conversation-tools'
import type { MaterialEvidence, RetrievalEvidence, WebSearchEvidence } from './evidence'
import type { ProblemSource } from './problem-text'

/** 回应的出路：安全模板短路 / 会话工具出卡 / 用模型的澄清问题代替回答 / 正常生成。 */
export type TurnBranch = 'SAFETY_TEMPLATE' | 'TOOL_CARD' | 'CLARIFICATION' | 'GENERATED'

/** SKIPPED：模型提议了工具，但这一轮不执行（情绪不安全、要完整解法、拒答）。 */
export type TurnToolOutcome = 'EXECUTED' | ConversationToolRejection | 'SKIPPED'

/** 听写取证状态，与流水线的 DictationEvidence.status 同口径（这里重列一遍以免循环依赖）。 */
export type TurnDictationStatus = 'CARD' | 'CANDIDATES' | 'WORDS' | 'NO_SECTION' | 'NONE' | 'UNAVAILABLE'

/** 只发照片时的词表探测：没探 / 探到词表出了卡 / 探了但不是词表或读图失败。 */
export type TurnPhotoProbe = 'SKIPPED' | 'CARD' | 'NO_CARD'

export interface TurnTrace {
  branch: TurnBranch
  tool: { name: string; outcome: TurnToolOutcome } | null
  evidence: {
    dictation: TurnDictationStatus | null
    retrieval: RetrievalEvidence['status'] | null
    materials: MaterialEvidence['status'] | null
    /** 联网搜索取证状态（2026-12-07）：只有 WEB_LOOKUP 意图才非空 */
    webSearch: WebSearchEvidence['status'] | null
  }
  photoProbe: TurnPhotoProbe
  /** 是否用了确定性示例（算核解法） */
  lesson: boolean
  /** 题面的来历（S35）：模型给的题面通过校验时写明从哪来，没要 / 没给 / 没通过分别为 NONE / NONE / REJECTED。 */
  problemSource: ProblemSource
}

/** 在「全部留空」的基础上改写个别证据：给中途返回的分支用，免得每处手写一份四项字面量。 */
export function withEvidence(
  trace: TurnTrace,
  patch: Partial<TurnTrace['evidence']>,
): TurnTrace {
  return { ...trace, evidence: { ...trace.evidence, ...patch } }
}

/** 生成分支之外的出路都还没走到取证，取证状态一律留空。 */
const NO_EVIDENCE: TurnTrace['evidence'] = { dictation: null, retrieval: null, materials: null, webSearch: null }

/**
 * 工具这一栏：模型没提议为 null；提议了但这一轮不执行为 SKIPPED；执行了就照抄结果。
 * 名字走白名单，模型编的工具名统一记 UNKNOWN。
 */
export function toolTraceOf(toolCall: unknown, result: ConversationToolResult | null): TurnTrace['tool'] {
  if (toolCall === undefined) {
    return null
  }
  if (!result) {
    return { name: conversationToolNameOf(toolCall), outcome: 'SKIPPED' }
  }
  return { name: result.name, outcome: result.outcome }
}

/** 没走到取证就返回的轮次（安全短路、工具出卡、澄清）：取证留空、没探照片、没用示例。 */
export function earlyTurnTrace(branch: Exclude<TurnBranch, 'GENERATED'>, tool: TurnTrace['tool']): TurnTrace {
  return { branch, tool, evidence: NO_EVIDENCE, photoProbe: 'SKIPPED', lesson: false, problemSource: 'NONE' }
}
