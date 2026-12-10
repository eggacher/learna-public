/**
 * S5 错题本接口的共享类型；运行时校验由错题服务负责。
 * 本文件与 DDD §4.4 对齐：KnowledgePoint 由错题本上下文定义并拥有，下游只做值拷贝。
 */

/** 学科：与 S4 批改对齐，S5 首版不扩大到语文（卡片「已确定的规则与范围」）。 */
export type MistakeCollectionReason = 'WRONG' | 'CORRECTED' | 'NEEDED_HELP' | 'PRACTICE'

/**
 * 错题学科。语文只走拍题/教辅入口：批改（GradingSubject）只做数学与英语，
 * 所以语文错题没有批改错因，错因来自 AI 推断。
 */
export type MistakeSubject = 'MATH' | 'CHINESE' | 'ENGLISH' | 'UNKNOWN'

/** 年级段：一份知识点树 + 节点标注适用段，不为每个年级建独立树（D3 拍板）。 */
export type GradeBand = 'PRIMARY_3_6' | 'JUNIOR_7_9'

/** 来源类型：与 DDD §4.4 的 SourceType 同名，不新增值。 */
export type MistakeSourceType = 'GRADING_REPORT' | 'DIRECT_PHOTO' | 'TUTOR_SESSION'

/**
 * 知识点节点视图。层级固定为「学科 → 大类 → 主题 → 知识点」（拍板 2）。
 * S6/S7 通过 knowledgePointId 做值拷贝引用，不各自演化词表。
 */
export interface KnowledgePointView {
  /** ULID；稳定标识，节点改名不改变它 */
  knowledgePointId: string
  subject: MistakeSubject
  category: string
  topic: string
  label: string
  /** 规范化后的 subject/category/topic/label，唯一索引；用于「优先复用已有节点」的精确匹配 */
  path: string
  gradeBands: GradeBand[]
  /** 节点内容版本；改名或挪动层级时递增 */
  version: number
}

/**
 * 来源引用。GRADING_REPORT 用 (reportId, frameId) 定位——S4 的三个事件 payload 都不含
 * mistakeId，这是错题服务能反查来源的唯一业务键（P 核对发现 5）。
 */
export interface MistakeSourceRef {
  type: MistakeSourceType
  /** type 为 GRADING_REPORT 时必填 */
  reportId?: string
  /** type 为 GRADING_REPORT 时必填 */
  frameId?: string
  /** type 为 DIRECT_PHOTO 时必填 */
  photoId?: string
  /** 该来源在 S4 侧的最新题框版本；事件乱序比较的唯一依据（occurredAt 不保证有序） */
  revision: number
}

/**
 * 单个来源的资格。申诉中/待确认表示在这里，不扩张正式错题状态。
 * REVOKED：该来源的错误证据已被改判撤销，永久失效。
 */
export type MistakeSourceEligibility = 'ACTIVE' | 'SUSPENDED' | 'REVOKED'

/** 正式错题状态，沿用 DDD §4.4，不新增值。 */
export type MistakeStatus = 'ACTIVE' | 'REMOVED_BY_OVERTURNING'

/**
 * 整题资格：仍有任一 ACTIVE 来源即 ACTIVE；全部来源暂停（复核中/待确认）则 SUSPENDED。
 * 全部来源 REVOKED 时整题转为 REMOVED_BY_OVERTURNING，不会停留在 SUSPENDED。
 */
export type MistakeEligibility = 'ACTIVE' | 'SUSPENDED'

// --- 收录操作 ---

/** 收录操作级状态：分类与去重跑完才算 COMPLETED，逐题结果看 items。 */
export type MistakeCollectionStatus = 'PROCESSING' | 'COMPLETED' | 'FAILED'

/** 逐题状态。分类失败不算成功，也不发收录事件（拍板 3）。 */
export type MistakeCollectionItemStatus =
  | 'PROCESSING'
  | 'COLLECTED'
  | 'DUPLICATE'
  | 'REJECTED'
  | 'FAILED'

/** 逐题失败/拒绝的固定原因码；不透传供应商原文。 */
export type MistakeCollectionItemErrorCode =
  | 'MISTAKE_SOURCE_NOT_FOUND'
  | 'MISTAKE_SOURCE_NOT_ELIGIBLE'
  | 'MISTAKE_SOURCE_REVISION_CONFLICT'
  | 'MISTAKE_CLASSIFICATION_FAILED'
  /** 分类模型不可用（未配 Key / 超时 / 5xx）：与「认不出」区分，可重试 */
  | 'MISTAKE_CLASSIFIER_UNAVAILABLE'
  | 'MISTAKE_INTERNAL_ERROR'

/** 报告来源：服务端回查 S4 快照判定资格，客户端不能自报 result=WRONG。 */
export interface MistakeCollectionFromReportSource {
  type: 'GRADING_REPORT'
  reportId: string
  frameId: string
  /** 客户端看到的题框版本；服务端不一致时返回逐题冲突，不自动收录新版本 */
  expectedRevision: number
}

/** 独立拍题来源：孩子确认后的题干快照，不伪造批改或辅导来源。 */
export interface MistakeCollectionFromPhotoSource {
  type: 'DIRECT_PHOTO'
  photoId: string
  /** 孩子确认过的内容；question 必填，不要求编造错误答案 */
  confirmed: {
    question: string
    studentAnswer?: string | null
    subject?: MistakeSubject | null
    /** 孩子确认的图形依赖标记；旧客户端可能不提供。 */
    hasDiagram?: boolean
  }
}

export type MistakeCollectionSource =
  | MistakeCollectionFromReportSource
  | MistakeCollectionFromPhotoSource

export interface MistakeCollectionItemRequest {
  collectionReason?: MistakeCollectionReason
  /** 客户端生成、本次请求内唯一；响应按它回对，避免依赖数组下标 */
  clientItemId: string
  source: MistakeCollectionSource
  /** 重试失败项时带上原 itemId，服务端用于串联历史；不改变去重结果 */
  retryOfItemId?: string | null
}

export interface CreateMistakeCollectionRequest {
  items: MistakeCollectionItemRequest[]
}

/** 创建收录操作：202 之前不可宣称成功，逐题结果靠轮询 GET 取。 */
export interface CreateMistakeCollectionResponse {
  collectionId: string
  status: MistakeCollectionStatus
}

export interface MistakeCollectionItemView {
  itemId: string
  clientItemId: string
  status: MistakeCollectionItemStatus
  mistakeId: string | null
  errorCode: MistakeCollectionItemErrorCode | null
}

export interface MistakeCollectionView {
  collectionId: string
  childId: string
  status: MistakeCollectionStatus
  createdAt: string
  items: MistakeCollectionItemView[]
}

// --- 错题列表与详情 ---

/** 列表项：只带筛选与识别所需字段，不搬运整题长文本。 */
export interface MistakeEntrySummary {
  collectionReasons?: MistakeCollectionReason[]
  hasCorrectedAnswer?: boolean
  mistakeId: string
  subject: MistakeSubject
  /** 题干摘要（服务端截断），详情才返回完整原题 */
  questionExcerpt: string
  knowledgePoint: KnowledgePointView | null
  /** PENDING=排队待分类；CLASSIFIED=已归类；UNCLASSIFIED=模型明确认不出（等骨架扩充后重跑） */
  classificationStatus: 'PENDING' | 'CLASSIFIED' | 'UNCLASSIFIED'
  status: MistakeStatus
  eligibility: MistakeEligibility
  /** 来源数量；>1 表示同题被多次收录，来源全撤销才移出 */
  sourceCount: number
  collectedAt: string
}

export interface ListMistakesResponse {
  items: MistakeEntrySummary[]
  nextCursor: string | null
}

/** 语义索引整体状态（详情页用）。 */
export type MistakeIndexState = 'PENDING' | 'PROCESSING' | 'READY' | 'FAILED' | 'NOT_INDEXED'

export interface MistakeIndexStatus {
  status: MistakeIndexState
  /** 失败原因码，不透传供应商原文 */
  errorCode: string | null
  chunkCount: number
}

export interface MistakeSourceView {
  collectionReason?: MistakeCollectionReason
  currentResult?: string | null
  sourceRef: MistakeSourceRef
  eligibility: MistakeSourceEligibility
  collectedAt: string
}

export interface MistakeDetailView {
  mistakeId: string
  childId: string
  subject: MistakeSubject
  status: MistakeStatus
  eligibility: MistakeEligibility
  question: string
  studentAnswer: string | null
  /** 错因：这次作答具体错在哪一步（批改侧判定时产生），与解题思路分开；未留存时为 null */
  errorReason: string | null
  /**
   * AI 推断的错因：拍题来源没有批改证据，由模型看原图与作答推断，界面必须标注为推断。
   * 与 errorReason 分栏：有批改错因时不显示推断，推断也不得覆盖批改错因。
   */
  inferredErrorReason?: string | null
  /** 推断的错因大类（固定清单之一）；未推断或判断不出为 null */
  inferredErrorType?: string | null
  explanation: string | null
  hasDiagram: boolean
  /** 短时效签名地址；过期需重新查询详情换取，不作为长期存储键 */
  imageUrl: string | null
  /** 图片已留存、后台重试留存，或来源未提供照片。 */
  imageStatus?: 'AVAILABLE' | 'PENDING' | 'MISSING'
  knowledgePoint: KnowledgePointView | null
  /** PENDING=排队待分类；CLASSIFIED=已归类；UNCLASSIFIED=模型明确认不出（等骨架扩充后重跑） */
  classificationStatus: 'PENDING' | 'CLASSIFIED' | 'UNCLASSIFIED'
  sources: MistakeSourceView[]
  collectedAt: string
  updatedAt: string
  /** 记录版本；恢复、来源增删都会递增 */
  version: number
  /**
   * 语义索引状态：与「是否已收录」分开表达。
   * PENDING/PROCESSING 显示「索引处理中」，FAILED 显示「索引失败（不影响复习）」，
   * 绝不能让用户以为错题没保存成功。
   */
  index: MistakeIndexStatus
}

// --- 跨服务只读查询（S6 取原题快照出题） ---

/**
 * 供复习调度取原题快照的内部视图：只读、只认内部令牌。
 * 不带签名图片地址——出题只用文字题干，原题图片不进入提示词以外的环节。
 */
export interface MistakeSnapshotView {
  mistakeId: string
  childId: string
  subject: MistakeSubject
  status: MistakeStatus
  eligibility: MistakeEligibility
  question: string
  studentAnswer: string | null
  explanation: string | null
  /** 判图未完成时，false 只是历史默认值，不代表纯文字题。 */
  hasDiagram: boolean
  diagramAssessmentStatus: 'UNKNOWN' | 'CONFIRMED'
  imageAvailable: boolean
  knowledgePoint: KnowledgePointView | null
  /** PENDING=排队待分类；CLASSIFIED=已归类；UNCLASSIFIED=模型明确认不出（等骨架扩充后重跑） */
  classificationStatus: 'PENDING' | 'CLASSIFIED' | 'UNCLASSIFIED'
  /** 最早一条来源，供复习侧展示「原题出处」 */
  sourceRef: MistakeSourceRef | null
  collectedAt: string
  version: number
}

// --- 独立拍题 ---

export interface UploadMistakePhotoResponse {
  photoId: string
  width: number | null
  height: number | null
}

/** 单题识别结果：只识别题干与作答，不判定对错，也不产生 WRONG 结果。 */
export interface RecognizeMistakePhotoResponse {
  question: string
  studentAnswer: string | null
  subject: MistakeSubject | null
  hasDiagram: boolean
  /** 识别置信度；低置信度返回可编辑草稿，由孩子确认后再收录 */
  confidence: number | null
  /** 供确认界面回显原图 */
  imageUrl: string
}

// --- 语义检索（R 小步；S8 通过网关消费） ---

/**
 * 语义块类型。CONDITION/STEP/ANSWER 是切片策略产出的真实类型，
 * 不合并进 STEM：子问回取共用条件、作答单独成块都靠它们区分。
 * EXPLANATION 是完整解析，ERROR_CAUSE 是这次作答的错因（批改侧判定理由），二者都是解析材料、不是题干。
 */
export type MistakeChunkType =
  | 'STEM'
  | 'SUB_QUESTION'
  | 'CONDITION'
  | 'STEP'
  | 'ANSWER'
  | 'EXPLANATION'
  | 'ERROR_CAUSE'

/** 实际使用的检索路由；全文故障不能伪装成「没有错题」。 */
export type MistakeSearchRoute = 'FULLTEXT' | 'VECTOR'

/** 指标不可用时的降级原因；区分「未启用」与「执行失败」。 */
export type MistakeSearchDegradeReason =
  | 'RERANK_DISABLED'
  | 'RERANK_TIMEOUT'
  | 'RERANK_UNAVAILABLE'
  | 'RERANK_INVALID_RESPONSE'
  | 'EMBEDDING_UNAVAILABLE'
  | 'FULLTEXT_UNAVAILABLE'

export interface SearchMistakesRequest {
  query: string
  subject?: MistakeSubject
  knowledgePointId?: string
  limit?: number
}

export interface MistakeSearchHit {
  mistakeId: string
  chunkId: string
  chunkType: MistakeChunkType
  /** 命中块所属的索引代次；策略/模型重建后会变，用于判断结果是否过期 */
  contentVersion: number
  excerpt: string
  sourceRef: MistakeSourceRef
  /** 以下为 S5 顺带返回的展示字段，S8 可直接忽略按需回查详情 */
  question?: string
  knowledgePoint?: { knowledgePointId: string; path: string; label: string }
  /** 命中子问/解析块时带回题干，避免只看到半句 */
  stem?: string | null
  hasDiagram?: boolean
  eligibility?: MistakeEligibility
  imageUrl?: string | null
}

export interface SearchMistakesResponse {
  hits: MistakeSearchHit[]
  /** 本次真实走过的路，供 S8 与前端解释召回来源 */
  routes: MistakeSearchRoute[]
  rerank: {
    applied: boolean
    degraded: boolean
    reason?: MistakeSearchDegradeReason
    modelVersion?: string
  }
  indexStatus: 'READY' | 'PARTIAL' | 'UNAVAILABLE'
  degradedReasons: MistakeSearchDegradeReason[]
}
