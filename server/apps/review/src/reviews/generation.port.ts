/**
 * 出题端口（D2：外部模型只经端口进入，测试用假实现替换）。
 * 生成失败必须抛固定错误码，由 worker 落库退避；不得把供应商原文透给客户端。
 */
import type { ReviewQuestionDiagram } from '@learna/contracts'

export const GENERATOR = Symbol('REVIEW_GENERATOR')

export interface GenerationInput {
  /** 原题题干（S5 快照），为空时只凭知识点出题 */
  sourceQuestion: string | null
  sourceStudentAnswer: string | null
  sourceExplanation: string | null
  subject: string
  /** 主要复习知识点路径；分类未完成时为空 */
  knowledgePointPath: string | null
  gradeLevel: string | null
  /** 仅已确认依赖图的原题带入；不得持久化图片字节。 */
  sourceImage?: { content: Buffer; contentType: string }
}

export interface GeneratedQuestion {
  question: string
  diagram?: ReviewQuestionDiagram
  standardAnswer: string
  /** 能否本地精确比对：客观计算/填空为 true，开放表达为 false（走 LLM 判定） */
  judgeable: boolean
  hint: string
  /** 答错后展示的分步讲解：先引导思路、后完整解法 */
  explanation: string
  /**
   * 主要复习知识点路径。由调度上的知识点值拷贝给定，模型只能回传同一个值：
   * 候选词表归 S5 所有，复习侧不查表、不新造节点（AC-063 只更新这一个点）。
   */
  mainKnowledgePointPath: string | null
}

export interface GenerationPort {
  generate(input: GenerationInput): Promise<GeneratedQuestion>
}

/** 判定端口：文本走精确比对或文本模型，图片走多模态模型。 */
export const JUDGE = Symbol('REVIEW_JUDGE')

export interface JudgeInput {
  question: string
  standardAnswer: string
  answerText?: string
  answerImage?: { content: Buffer; contentType: string }
}

export interface JudgeVerdict {
  /** UNDETERMINED 表示「判不了」（照片不清、答案不完整），不推进也不重置进度 */
  result: 'CORRECT' | 'WRONG' | 'UNDETERMINED'
  /** 判不了时缺什么，直接给家长/孩子看 */
  reason: string | null
}

export interface JudgePort {
  judgeText(input: JudgeInput): Promise<JudgeVerdict>
  judgeImage(input: JudgeInput): Promise<JudgeVerdict>
}
