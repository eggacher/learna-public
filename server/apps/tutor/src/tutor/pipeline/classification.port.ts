/**
 * 意图与情绪分档端口（B 步，拍板 #15 的五类意图 + PRD 4.6 的三档情绪）。
 *
 * 为什么把「检索用查询词」也放在这里：模型/规则一次读完孩子这句话，
 * 顺手给出该检索什么；分两步猜会让「回顾错题」的问法被拆成两次理解。
 */
import type { TutorEmotionLevel } from '@learna/contracts'
import type { TutorIntent } from '../reply-pipeline.port'

export const CLASSIFIER = Symbol('TUTOR_CLASSIFIER')

export interface ClassificationInput {
  history?: import('./context-budget').HistoryMessage[]
  text: string
  stillStuck: boolean
  hasImage: boolean
  taskTitle: string | null
}

export interface TutorClassification {
  toolCall?: unknown
  clarification?: string
  intent: TutorIntent
  emotionLevel: TutorEmotionLevel
  /** 回顾错题时的检索查询词；其余意图为 null（不检索） */
  searchQuery: string | null
  /**
   * 孩子是否明确要求用动画讲解（S18 拍板 #15）：带题面的说法句式太多，规则认不全，由读完这句话的分档一并回答，
   * 不加调用次数。独立动画句在入口已转成固定载荷，不依赖这一项。
   */
  animationRequested: boolean
  modelVersion: string
}

export interface ClassifierPort {
  classify(input: ClassificationInput): Promise<TutorClassification>
}
