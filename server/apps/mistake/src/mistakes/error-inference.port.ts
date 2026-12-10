/**
 * 拍题来源的错因推断端口。
 *
 * 拍题收录没有批改证据（孩子自己说做错了），错因只能由模型看原图和作答推断，
 * 因此与批改判定的 errorReason 分开存、分开展示。推断可能错：调用方负责标注、清除，
 * 并保证它不进语义索引、不影响统计与复习调度。
 */
export const ERROR_INFERRER = Symbol('MISTAKE_ERROR_INFERRER')

/**
 * 错因类型的固定大类。清单外的输出一律视为不合法——模型自由造词会让学情按类型汇总时
 * 把同一个问题拆成几种说法。
 */
export const INFERRED_ERROR_TYPES = [
  '概念理解错误',
  '审题错误',
  '方法选择错误',
  '漏情况',
  '步骤不完整',
  '计算错误',
  '其他',
] as const

export type InferredErrorType = (typeof INFERRED_ERROR_TYPES)[number]

export interface ErrorInferenceInput {
  image: Buffer
  contentType: string
  question: string
  studentAnswer: string
}

export interface ErrorInferenceResult {
  /** 错在哪一步；模型看不清或认为作答正确时为空，不硬凑 */
  errorReason: string | null
  /** 错因大类；与 errorReason 同时为空 */
  errorType: InferredErrorType | null
}

export interface ErrorInferencePort {
  /** 推断器身份：与落库的观测记录同源，换模型后可据此重置失败任务 */
  readonly identity: string
  infer(input: ErrorInferenceInput): Promise<ErrorInferenceResult>
}
