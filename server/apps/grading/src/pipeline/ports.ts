/**
 * 流水线的三个外部端口（矫正增强、切题、视觉判题）。
 * 全部按端口-适配器封装：真实实现走网络，测试用受控替身替换，
 * 换供应商不需要改流水线本身。
 *
 * 边界（已拍板）：视觉模型只判「给定题图里的作答对不对」，
 * 不产出题框、不产出坐标；题框与题图一律来自切题检测器。
 */

import type { GpuGradingPreview } from '@learna/contracts'
import type { QuestionObservation } from './segmentation/observations'

/** 切题框：百分比坐标（0–100），与前端题框显示口径一致。 */
export interface DetectedBox {
  x: number
  y: number
  width: number
  height: number
}

export interface PreprocessResult {
  /** 矫正增强后的图片字节；全链路只用这一张。 */
  image: Buffer
  contentType: string
  /** 预处理说明码，仅用于排障。 */
  code: string
  /** 预处理告警（如增强过程的复核提示）；降级建预览快照时展示给家长。 */
  warnings?: string[]
}

export interface ImageProcessorPort {
  /** 矫正 + 去阴影 + 摆正；失败必须抛 GradingProviderError。 */
  preprocess(input: { image: Buffer; contentType: string }): Promise<PreprocessResult>
}

/**
 * 切题结果带裁好的题图：百度试卷切题接口本来就返回逐题小图，
 * 本地再裁一次既多一份实现又容易与坐标不一致，故让端口直接给题图。
 */
export interface CutQuestion {
  /** 同一次识别返回的元素证据，未确认归属前不能用于自动拆框。 */
  observation?: QuestionObservation
  /**
   * 候选题号原文（如 1、3、4、例1）；GPU 档健康判据据此检查连续性。
   * 「大题、小题」拼接形取开头数字为主号。
   */
  label?: string
  box: DetectedBox
  /** 题图；多区域候选由流水线按 contentRegions 现裁，可为空。 */
  image?: Buffer
  contentType?: string
}

/** GPU 档降级建快照用的完整待复核候选（百分比坐标，与预览接口同构）。 */
export type GpuReviewCandidates = Pick<
  GpuGradingPreview,
  'status' | 'questions' | 'unassigned' | 'associationSuggestions' | 'continuationSuggestions'
> & {
  enhancementReasons: string[]
  reasons: string[]
}

/** 切题端口返回：候选框与页级告警一起给；GPU 档额外带降级所需的复核候选。 */
export interface PaperCutResult {
  cuts: CutQuestion[]
  /** 整页级告警（如「文字紧贴边缘可能截断」）；无告警为空数组。 */
  warnings: string[]
  /** GPU 档专用：健康判据不过时用它建待确认预览快照。 */
  review?: GpuReviewCandidates
}

export interface PaperCutPort {
  /**
   * 返回切题结果，顺序即页面阅读顺序（流水线仍会按坐标重排兜底）。
   * 带上页面像素尺寸：切题供应商给的是像素坐标，契约要百分比，换算放在适配器内。
   */
  cut(input: { image: Buffer; contentType: string; width: number; height: number }): Promise<PaperCutResult>
}

/**
 * GPU 档的切题风险评估：判据不满足时报告提示可能遗漏，不阻断自动批改。
 */
export interface AutoConfirmStage {
  evaluate(input: { cuts: CutQuestion[]; warnings: string[] }): { ok: true } | { ok: false; reason: string }
}

export interface FrameGradeInput {
  frameId: string
  /** 该题的题图（切题供应商返回），低置信复核也用它。 */
  crop: { image: Buffer; contentType: string }
  /** 整页处理图：题干/图表被切开时补充上下文。 */
  page: { image: Buffer; contentType: string }
  /**
   * 只关注整页中的这个区域（百分比坐标）。
   * 调框重检时用它把孩子的调整告诉模型：坐标是「传进去的」，不是让模型输出坐标。
   */
  region?: DetectedBox
  /** 申诉时孩子写的说明，作为补充上下文。 */
  note?: string
  /** 申诉时补充的照片。 */
  extraImage?: { image: Buffer; contentType: string }
}

/** 多小题讲解的分段行：label 是「第1题/左侧」这类短标签，verdict 复用判定枚举。 */
export type ExplanationItem = {
  label: string
  /** 这一小题的完整题干；独立小题拆收进错题本时用它独立成题。 */
  question: string
  studentLine: string
  verdict: 'CORRECT' | 'WRONG' | 'UNDETERMINED'
  detail: string
}

export interface FrameGradeResult {
  frameId: string
  question: string
  studentAnswer: string
  result: 'CORRECT' | 'WRONG' | 'UNDETERMINED'
  explanation: string
  /** 题干含多个独立小题时模型的逐项分段；单小题或旧响应为空。 */
  explanationItems?: ExplanationItem[]
  /**
   * 小题间的依附关系：INDEPENDENT 各自完整独立成题（错题本可拆收错项），
   * SHARED 共享题干/原文/推导（整框收录）；缺失视为 SHARED。
   */
  itemRelation?: 'INDEPENDENT' | 'SHARED'
  errorReason: string | null
  knowledgePointName: string | null
  /** 0–1；低于阈值时流水线会带题图再复核一次。 */
  confidence: number
}

/** 判题结果：附带学科识别，前端不再选学科，改由模型判断后回填报告。 */
export interface GradeResponse {
  /** 已知学科原样带回；让模型判断时是识别结果，判断不了为 null。 */
  subject: string | null
  frames: FrameGradeResult[]
}

export interface VisionGraderPort {
  grade(input: { subject: string | null; frames: FrameGradeInput[] }): Promise<GradeResponse>
}

/** 供应商错误的分类：决定是否重试、失败码与是否整批失败。 */
export type ProviderErrorKind = 'TIMEOUT' | 'UNAVAILABLE' | 'BAD_RESPONSE' | 'REJECTED' | 'ORIENTATION_UNCERTAIN'

export class GradingProviderError extends Error {
  constructor(
    readonly kind: ProviderErrorKind,
    readonly provider: string,
    readonly detail: string,
  ) {
    super(`${provider}:${kind}: ${detail}`)
  }
}
