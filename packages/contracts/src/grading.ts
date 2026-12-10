/**
 * S4 批改接口的共享类型；运行时校验由批改服务负责。
 * 坐标约定：题框为**处理图**上的百分比坐标（0–100，左上原点），全链路同一张图。
 */
export type GradingSubject = 'MATH' | 'ENGLISH'

/**
 * 报告级状态：处理中 / 完成 / 失败（技术失败，不是学术判定） /
 * 待预览确认（机器切题未过健康判据，等待家长核对题框后恢复批改）。
 */
export type GradingReportStatus = 'PROCESSING' | 'COMPLETED' | 'FAILED' | 'PENDING_CONFIRM'

/** 逐题判定：待处理 / 正确 / 错误 / 待确认（无法确定，不计入学情证据）。 */
export type GradingFrameResult = 'PENDING' | 'CORRECT' | 'WRONG' | 'UNDETERMINED'

/** 多小题讲解的分段行；verdict 是该小题自身的判定，不带 PENDING。 */
export interface GradingExplanationItem {
  label: string
  /** 该小题自己的题干；拆收进错题本时用它独立成题，老数据可能缺。 */
  question?: string
  studentLine: string
  verdict: Exclude<GradingFrameResult, 'PENDING'>
  detail: string
}

/** 小题间的依附关系：SHARED 共享材料整框收录，INDEPENDENT 可拆收错项。 */
export type GradingItemRelation = 'INDEPENDENT' | 'SHARED'

/** 申诉状态：未申诉 / 申诉中 / 维持原判 / 改判正确 / 待确认。 */
export type GradingAppealStatus = 'NONE' | 'APPEALING' | 'UPHELD' | 'OVERTURNED' | 'UNDETERMINED'

/** 报告失败原因；只暴露固定安全码，不透传供应商原文。 */
export type GradingFailureCode =
  | 'IMAGE_UNREADABLE'
  | 'IMAGE_ORIENTATION_UNCERTAIN'
  | 'CORRECTION_FAILED'
  | 'PAPER_CUT_FAILED'
  | 'MODEL_OUTPUT_INVALID'
  | 'MODEL_TIMEOUT'
  | 'MODEL_UNAVAILABLE'
  | 'INTERNAL_ERROR'

/** 归一化题框：x/y 为左上角，width/height 为正，整体不越界。 */
export interface GradingBox {
  x: number
  y: number
  width: number
  height: number
}

/** 仅供人工复核的增强图和题目候选，不能直接作为自动批改输入。 */
export interface GpuReviewQuestion {
  label: string
  regions: GradingBox[]
  materials: GradingBox[]
}

export interface GpuGradingPreview {
  /** 不可变预览快照标识；后续确认必须关联该快照。 */
  previewId: string
  /** 草稿版本，用于并发保存时检查是否已被其他设备修改。 */
  revision: number
  /** 已确认时返回关联报告；确认后草稿不可再修改。 */
  confirmedReportId: string | null
  status: 'needs-review'
  /** 增强图 PNG 的 Base64 内容，坐标均基于这一张图。 */
  imageBase64: string
  /** 原始上传图的短时签名地址，供核对增强过程是否丢失内容。 */
  originalImageUrl: string
  width: number
  height: number
  enhancementReasons: string[]
  questions: GpuReviewQuestion[]
  unassigned: GradingBox[]
  associationSuggestions: { label: string; region: GradingBox; reason: string }[]
  continuationSuggestions: { parentLabel: string; label: string; region: GradingBox; reason: string }[]
  reasons: string[]
}

/** 可保存完整题目草稿；旧客户端仍可按当前题目顺序仅提交正文区域。 */
export type SaveGpuGradingDraftRequest =
  | { expectedRevision: number; questions: GpuReviewQuestion[]; regions?: never }
  | { expectedRevision: number; regions: GradingBox[][]; questions?: never }

/** 家长明确核对整页及待确认区域后，才能创建批改报告。 */
export interface ConfirmGpuGradingPreviewRequest {
  expectedRevision: number
  acknowledgedPage: true
  taskId?: string | null
}

/** 最近一份预览的引用；不存在时两个字段均为空。 */
export interface LatestGpuGradingPreview {
  imageId: string | null
  previewId: string | null
}

export interface CreateGradingReportRequest {
  imageId: string
  /** 缺省即自动识别：学科由模型判断，前端不再让用户选。 */
  subject?: GradingSubject
  /** 完成任务后的检查带入；自主检查为 null/缺省。 */
  taskId?: string | null
}

export interface CreateGradingReportResponse {
  reportId: string
  status: GradingReportStatus
}

/**
 * 图片上传响应。reportId 仅为便于排障，不含任何图片内容。
 * url 为短时效签名地址，过期后需重新查询报告换取新地址。
 */
export interface UploadGradingImageResponse {
  imageId: string
  width: number | null
  height: number | null
}

/** 报告内的单题。question/studentAnswer/explanation 为空字符串表示模型未给出。 */
export interface GradingFrameView {
  frameId: string
  bbox: GradingBox
  /** 正文与共同材料的独立区域；旧单框记录不返回。 */
  contentRegions?: { regions: GradingBox[]; materials: GradingBox[] }
  question: string
  studentAnswer: string
  result: GradingFrameResult
  explanation: string
  /** 多小题讲解分段；旧报告与单小题题没有该字段，前端回落整段 explanation。 */
  explanationItems?: GradingExplanationItem[]
  /** 多小题的依附关系；老报告或单小题缺失，缺省按 SHARED 处理。 */
  itemRelation?: GradingItemRelation
  errorReason: string | null
  knowledgePointName: string | null
  appealStatus: GradingAppealStatus
  /** 并发版本：题框调整与申诉都按此比较，旧版本写入一律拒绝。 */
  revision: number
  /** 视觉判定置信度；前端可据此解释「为什么这题待确认」。 */
  confidence: number | null
  /** 批改侧给出的入库资格；最终校验仍在错题服务（S5）。 */
  canCollect: boolean
}

export interface GradingReportView {
  reportId: string
  childId: string
  /** 上传图的标识；待确认报告凭它打开对应的预览快照。 */
  imageId: string
  /** 模型识别出的学科；识别完成前为 null。 */
  subject: GradingSubject | null
  taskId: string | null
  status: GradingReportStatus
  createdAt: string
  /** 原上传图（未处理）的签名地址；处理失败时即报告展示图。 */
  originalImageUrl: string
  /** 实际批改用图（矫正后）的签名地址；未处理时为 null。 */
  processedImageUrl: string | null
  /** 技术失败的固定安全码；正常为 null。 */
  failureCode: GradingFailureCode | null
  /** 待预览确认报告对应的预览快照；其他状态为 null，确认后清空。 */
  pendingPreviewId: string | null
  /** 切题或图像存在风险，可能有题目遗漏。 */
  possibleMissingQuestions: boolean
  frames: GradingFrameView[]
}

export interface GradingReportSummary {
  reportId: string
  subject: GradingSubject | null
  taskId: string | null
  status: GradingReportStatus
  createdAt: string
  /** 报告题数（处理中为 0）。 */
  frameCount: number
  wrongCount: number
  undeterminedCount: number
  thumbnailUrl: string
}

export interface ListGradingReportsResponse {
  items: GradingReportSummary[]
  nextCursor: string | null
}

export interface AdjustGradingFrameRequest {
  bbox: GradingBox
  expectedRevision: number
}

export interface CreateGradingAppealRequest {
  note?: string | null
  supplementaryImageId?: string | null
  expectedRevision: number
}

/** 调框响应：带回新版本号与「重检中」状态，前端据此轮询报告。 */
export interface AdjustGradingFrameResponse {
  frameId: string
  bbox: GradingBox
  revision: number
  result: GradingFrameResult
  reportStatus: GradingReportStatus
}

export interface CreateGradingAppealResponse {
  appealId: string
  status: GradingAppealStatus
}
