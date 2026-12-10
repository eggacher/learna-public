/**
 * 知识点分类端口（B 小步接真实模型，A 先用受控替身）。
 * 只输出「挂到已有节点」的结果；认不出就返回 null，由调用方按分类失败处理，
 * 不允许模型随手造新节点（D2 拍板）。
 */
import type { MistakeSubject } from '@learna/contracts'

export const CLASSIFIER = Symbol('MISTAKE_CLASSIFIER')

/**
 * 这些原因是分类的「结论」而不是故障：题目确实不在现有知识点骨架里。
 * 落终态 UNCLASSIFIED 后不再重试；骨架扩充或换模型后用重分类接口重跑。
 */
export const TERMINAL_CLASSIFICATION_REASONS = [
  'MODEL_NULL',
  'NO_CANDIDATES',
  'OUT_OF_CATALOG',
  'NODE_NOT_FOUND',
] as const

export interface ClassificationInput {
  question: string
  /** S4 给的候选名称只作提示，不能当成已完成分类 */
  candidateHint?: string | null
  subject?: MistakeSubject | null
  gradeBand?: 'PRIMARY_3_6' | 'JUNIOR_7_9' | null
}

export interface Classification {
  subject: MistakeSubject
  category: string
  topic: string
  label: string
  /** 记录 prompt/模型/词表版本，便于重建与追溯 */
  classifierVersion: string
}

export interface ClassificationDiagnostic {
  classification: Classification | null
  reason: string | null
  response: string | null
  model: string
}
export interface ClassificationPort {
  /** 分类器身份：与落库 classificationModel 同源（fake 或裸模型名），供换模型时重置旧终态用 */
  readonly identity: string
  classifyDetailed?(input: ClassificationInput): Promise<ClassificationDiagnostic>
  classify(input: ClassificationInput): Promise<Classification | null>
}
