/**
 * 生成端口：只负责「把证据讲成孩子听得懂的话」，不做安全检查、不发事件。
 * 安全短路（SEVERE 固定模板）在流水线上游完成——那条路径不能依赖任何模型（拍板 #4）。
 */
import type { TutorClarificationOption, TutorEmotionLevel, WebSearchSourceView as WebSourceView } from '@learna/contracts'
import type { TutorIntent } from '../reply-pipeline.port'
import type { ProjectionEvidence, MaterialEvidence, RetrievalEvidence } from './evidence'
import type { DictationEvidence } from './tutor-pipeline'
import type { HistoryMessage } from './context-budget'

export const GENERATOR = Symbol('TUTOR_GENERATOR')

export interface TutorGeneratorInput {
  intent: TutorIntent
  /** SEVERE 永远不会进来：重度回应是固定模板，不经模型 */
  emotionLevel: Exclude<TutorEmotionLevel, 'SEVERE'>
  session: {
    type: 'GENERAL_CHAT' | 'FOCUS_HELP'
    taskTitle: string | null
    subject: string | null
    rollingSummary: string | null
  }
  message: {
    text: string
    stillStuck: boolean
    hasImage: boolean
    /** 已读出的题图字节：多模态生成直接看图用；null 表示没图或图没能读取 */
    image: { mimeType: string; base64: string } | null
  }
  /**
   * 要不要模型顺带写出题面（S35）：要完整解法的轮次（动画要用），或带图的提问 / 求助轮
   * （把图里的题转写落库，之后的「还是不会」才有题面）。缺省不要；不给时输出里没有 problemText。
   */
  problemTextWanted?: boolean
  /** 按预算裁过的历史原文（含本轮），正序 */
  history: HistoryMessage[]
  retrieval: RetrievalEvidence | null
  /** 教辅证据（S13）：与错题证据并列的第二证据源；问教材内容时才有意义，取不到为 null */
  materials: MaterialEvidence | null
  /** 听写取证（S13 D 步）：词表卡片/候选/追问/没找到/不可用；仅 DICTATION 意图非 null */
  dictation: DictationEvidence | null
  projection: ProjectionEvidence | null
  /**
   * 联网查资料（2026-12-07）：仅 WEB_LOOKUP 意图为 true。
   * 搜索发生在模型调用内部（DeepSeek 联网工具，服务端完成、不单独计费），
   * 所以这里只是一个开关，不再有独立的「先搜再拼提示词」这一步。
   */
  webLookup: boolean
}

export interface TutorGeneratorOutput {
  text: string
  /**
   * 联网查资料的结果（2026-12-07）。仅 webLookup 为 true 时有时：
   * - HIT：搜到来源，sources 非空，前端列出来让孩子点开核对；
   * - NONE：搜了但一条来源都没有（如实说没搜到）；
   * - UNAVAILABLE：联网这一步失败（供应商不可用/超时），回应要如实说没搜成；
   * - NOT_CONFIGURED：没配模型凭据，联网用不了。
   */
  webSearch?: { status: 'HIT' | 'NONE' | 'UNAVAILABLE' | 'NOT_CONFIGURED'; queries: string[]; sources: WebSourceView[] }
  /** 仅 stillStuck 时给；同一轮只给一次（拍板 #2） */
  fullSolution?: string
  /**
   * 本轮所讲的题的原文（S35，仅 problemTextWanted 时有）：带图是图里题目的转写，
   * 题目在对话里是那一轮的逐字摘录，没有具体题目为 null。只是模型的自述，由流水线校验后才采用。
   */
  problemText?: string | null
  speakable?: boolean
  modelVersion: string
  /** 多命中候选卡片由流水线从检索证据得出，生成端不需要也不应该自己编 */
  clarificationOptions?: TutorClarificationOption[]
}

export interface GeneratorPort {
  generate(input: TutorGeneratorInput, onPartial?: (field: 'text' | 'fullSolution', value: string) => Promise<void>): Promise<TutorGeneratorOutput>
}
