/**
 * 回应生成端口（B 步接真实分类/检索/生成，A 步先有骨架让会话链路可测）。
 *
 * 约定：端口只负责「拿到回应内容」，不做落库与事件——落库、情绪事件发布由 worker 统一做，
 * 这样换实现不会改变事务边界（D3：事务提交后再发事件）。
 */
import type {
  DictationCandidateView,
  DictationCard,
  DictationWordCard,
  TutorClarificationOption,
  TutorEmotionLevel,
  TutorIntent,
  TutorSessionType,
  WebSearchSourceView,
} from '@learna/contracts'
import type { TurnTrace } from './pipeline/turn-trace'

export const REPLY_PIPELINE = Symbol('TUTOR_REPLY_PIPELINE')

/** 意图类型统一落 contracts（前端要据此决定是否出「还是不会」），此处只做转出。 */
export type { TutorIntent }

export interface TutorReplyInput {
  childId: string
  sessionId: string
  session: {
    type: TutorSessionType
    relatedTaskId: string | null
    taskTitle: string | null
    subject: string | null
    rollingSummary: string | null
  }
  /** 本轮孩子消息：文字、题图与「还是不会」标记。image 是已读出的图片字节，供多模态生成直接看图 */
  message: {
    messageId: string
    text: string
    stillStuck: boolean
    imageId: string | null
    audioId: string | null
    /** 读图失败或超限时为 null：生成端按「有图但没能读取」的口径说话 */
    image: { mimeType: string; base64: string } | null
  }
  /**
   * 确定性示例选择（S18）：流水线在安全分类之后、确认这一轮要完整解法时才调用，
   * 返回算核已算好的题面与解法；没有可用示例返回 null。
   */
  resolveLesson?: () => { problem: string; solution: string } | null
  /**
   * 本会话最近一次听写卡（S26）：孩子说「再听一遍刚才那些词」时不重拍，直接从会话取回。
   * 只认最近一条带听写卡的小书童消息；更早的让孩子点历史卡片重新开始。
   */
  lastDictationCard: DictationWordCard | null
  /** 最近若干轮原文（正序，含本轮），B 步按拍板 #14 的优先级花预算 */
  recentHistory: {
    role: 'CHILD' | 'ASSISTANT'
    text: string
    stillStuck: boolean
  }[]
}

export interface TutorReplyDraft {
  /** Markdown 子集 + LaTeX 源文（拍板 #10），原样落库 */
  text: string
  /** 多命中候选卡片（拍板 #3） */
  clarificationOptions?: TutorClarificationOption[]
  /** 听写词表卡片（S13 D 步），唯一命中时携带 */
  dictationCard?: DictationCard
  /** 听写候选卡片（S13 D 步），多份同名板块时携带 */
  dictationCandidates?: DictationCandidateView[]
  /** 词条级听写确认卡（S26）：拍照或教辅点名取词，先确认再开始 */
  dictationWordCard?: DictationWordCard
  /** 联网查资料的来源（2026-12-07）：仅 WEB_LOOKUP 且搜到结果时携带；query 是实际查询词（已纠错字） */
  webSources?: { query: string; sources: WebSearchSourceView[] }
  /** 完整解法（拍板 #2）：按钮、独立动画句或分档认定的明确动画要求触发时携带 */
  fullSolution?: string
  /** 这一轮按「要完整解法」处理：动画只为这类回应生成（S18 拍板 #15） */
  solutionRequested?: boolean
  /** 流水线选用的确定性示例；有它时 fullSolution 就是它的解法，动画也用它的题面 */
  lesson?: { problem: string; solution: string }
  /** 可朗读标记（拍板 #6/#13） */
  speakable?: boolean
  emotionLevel: TutorEmotionLevel
  intent: TutorIntent
  modelVersion: string
  /** 本轮决策记录（S32）：只有固定枚举，worker 落到回应消息并记指标 */
  turnTrace: TurnTrace
}

export interface ReplyPipelinePort {
  generate(input: TutorReplyInput, onPartial?: (field: 'text' | 'fullSolution', value: string) => Promise<void>): Promise<TutorReplyDraft>
}
