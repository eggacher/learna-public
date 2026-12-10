/**
 * S6 复习调度接口的共享类型；运行时校验由复习服务负责。
 * 对齐 DDD §4.5：调度进度（SM-2）与知识点掌握度分开记录，本文件只描述复习侧。
 */
import type { KnowledgePointView, MistakeSourceRef, MistakeSubject } from './mistakes'

/**
 * 调度状态。DDD §4.5 三个状态 + 卡内补充的 SUSPENDED / CANCELLED。
 * AWAITING：等待到期，不在今日计划里；SCHEDULED_TODAY：已排入今日计划；
 * COMPLETED_TODAY：今日已完成（次日回落 AWAITING 或再排）；
 * SUSPENDED：来源申诉中/待确认，暂停复习资格（双向，恢复后回 AWAITING）；
 * CANCELLED：改判移出，终态（错题恢复时同一 scheduleId 回 AWAITING 并重置进度）。
 */
export type ReviewScheduleStatus =
  | 'AWAITING'
  | 'SCHEDULED_TODAY'
  | 'COMPLETED_TODAY'
  | 'SUSPENDED'
  | 'CANCELLED'

/** 暂停原因：申诉中与待确认都归结为来源证据无效，但保留区分便于排查。 */
export type ReviewSuspendedReason = 'APPEAL_PENDING' | 'UNDETERMINED'

/** SM-2 适配后的调度参数快照；对外只暴露理解间隔所需部分。 */
export interface ReviewScheduleProgress {
  /** 连续答对次数；答错归零 */
  repetition: number
  /** 难度因子，区间 [1.3, 2.8] */
  easeFactor: number
  /** 当前间隔天数 */
  intervalDays: number
}

/** 今日复习计划的一个条目。 */
export interface ReviewTodayItem {
  scheduleId: string
  mistakeId: string
  subject: MistakeSubject
  /** S5 分类尚未完成时为 null，前端显示「分类中」而不是报错 */
  knowledgePoint: KnowledgePointView | null
  scheduleStatus: ReviewScheduleStatus
  /** 该调度项今日是否已完成（含已完成但有多个 attempt 的情况） */
  completedToday: boolean
}

/** GET /reviews/today：当日计划与进度快照。 */
export interface TodayReviewView {
  /** 上海日历日 YYYY-MM-DD */
  date: string
  /** 当日生效的每日上限 */
  limit: number
  items: ReviewTodayItem[]
  /** 今日已完成数量；与 items 中 completedToday 的数量一致 */
  doneCount: number
}

/**
 * attempt 生命周期。GENERATING→READY→（提交后）JUDGING→JUDGED；
 * 生成失败落 GENERATION_FAILED，题目本身有问题落 INVALIDATED（不计进度）。
 */
export type ReviewAttemptStatus =
  | 'GENERATING'
  | 'READY'
  | 'GENERATION_FAILED'
  | 'JUDGING'
  | 'JUDGED'
  | 'INVALIDATED'

/**
 * 判定结果。UNDETERMINED 表示无法确定（照片不清、答案不完整）：
 * 不推进也不重置进度（AC-028），前端提示缺什么而不是让用户反复重试。
 */
export type ReviewAttemptResult = 'CORRECT' | 'WRONG' | 'UNDETERMINED'

/** 判定路径：精确比对（客观题）与多模态 LLM 判定，前端不需要区分但排障需要。 */
export type ReviewJudgingMode = 'EXACT' | 'LLM_TEXT' | 'LLM_IMAGE'

/** 提交前的提示：看过提示的作答不计入 S7 的近期正确率样本（AC-062）。 */
export interface ReviewHintView {
  hint: string
  /** 首次提交前调用即置 true；重复调用不重复记 */
  hintUsed: boolean
}

/** A 档模板图：绘图与题干核对使用同一份受限数据。 */
export type ReviewQuestionDiagram =
  | {
      type: 'BAR_CHART' | 'TABLE' | 'LINE_CHART' | 'PIE_CHART'
      title: string
      unit: string
      entries: { label: string; value: number }[]
      operation: 'READ' | 'SUM' | 'DIFFERENCE' | 'AVERAGE' | 'MAX'
      selected: number[]
    }
  | {
      type: 'ROUTE' | 'LINE_SEGMENT'
      points: string[]
      segments: number[]
      from: number
      to: number
      unit: string
    }
  | {
      type: 'RECTANGLE' | 'RIGHT_TRIANGLE'
      width: number
      height: number
      operation: 'AREA' | 'PERIMETER'
      unit: 'cm'
    }
  | {
      type: 'CYLINDER_NET'
      radius: number
      height: number
      unit: 'cm'
    }

/** attempt 详情：生成状态、题干、判定与讲解都在这里，靠轮询推进。 */
export interface ReviewAttemptView {
  attemptId: string
  scheduleId: string
  mistakeId: string
  childId: string
  status: ReviewAttemptStatus
  /** 生成完成前为空 */
  question: string | null
  /** 带图新题的程序模板数据，纯文字题为 null。 */
  questionDiagram: ReviewQuestionDiagram | null
  /** 标准答案仅用于服务端判定与「精确比对」标记，前端不展示 */
  judgeable: boolean
  /** 主要复习知识点：本次作答只更新它（AC-063） */
  mainKnowledgePoint: KnowledgePointView | null
  /** 关联原题的受控引用，前端据它展示「原题」入口 */
  sourceRef: MistakeSourceRef | null
  /** 原题题干快照，供「对照原题」展示 */
  sourceQuestion: string | null
  hint: string | null
  hintUsed: boolean
  /** 判定后才返回，答错时是先引导思路、后完整解法的分步文本 */
  result: ReviewAttemptResult | null
  explanation: string | null
  judgingMode: ReviewJudgingMode | null
  /** 生成/判定失败的固定原因码，不透传供应商原文 */
  errorCode: string | null
  /** 拍照作答时的短时效签名地址；文本作答为 null */
  answerImageUrl: string | null
  createdAt: string
  submittedAt: string | null
  judgedAt: string | null
}

export interface CreateReviewAttemptResponse {
  attemptId: string
  status: ReviewAttemptStatus
}

/** 提交作答：文本与图片二选一，同一个端点（卡内契约草案合并后）。 */
export interface SubmitReviewAnswerRequest {
  text?: string
  imageId?: string
}

export interface SubmitReviewAnswerResponse {
  attemptId: string
  /** 同步可判时直接给结果；异步判定时为 JUDGING，靠详情轮询 */
  status: ReviewAttemptStatus
  result: ReviewAttemptResult | null
  explanation: string | null
}

export interface UploadReviewImageResponse {
  imageId: string
}

/** 作答历史（详情与追溯用），新到旧。 */
export interface ReviewAttemptSummary {
  attemptId: string
  result: ReviewAttemptResult | null
  hintUsed: boolean
  attemptAt: string
}

export interface ListReviewAttemptsResponse {
  items: ReviewAttemptSummary[]
  nextCursor: string | null
}

/**
 * 举一反三（AC-019）：独立练习，不进调度、不占每日上限、不进学情样本。
 * 挂在 review 前缀下，避免被误读为错题服务的端点。
 */
export interface CreateReviewPracticeRequest {
  mistakeId: string
}

export interface ReviewPracticeView {
  practiceId: string
  mistakeId: string
  status: ReviewAttemptStatus
  question: string | null
  hint: string | null
  errorCode: string | null
  createdAt: string
}

export interface CreateReviewPracticeResponse {
  practiceId: string
  status: ReviewAttemptStatus
}

/** 复习接口的固定错误码（D5：错误一律 problem+json 的 type）。 */
export type ReviewErrorCode =
  | 'REVIEW_SCHEDULE_NOT_FOUND'
  | 'REVIEW_SCHEDULE_NOT_PLANNED'
  | 'REVIEW_ATTEMPT_NOT_FOUND'
  | 'REVIEW_ATTEMPT_ALREADY_SUBMITTED'
  /** 题目还在生成、或作答还没生成出来：让前端继续轮询，不是终态失败 */
  | 'REVIEW_ATTEMPT_NOT_READY'
  | 'REVIEW_IDEMPOTENCY_KEY_REQUIRED'
  | 'REVIEW_IDEMPOTENCY_CONFLICT'
  /** 文字与照片二选一，缺一个或多给一个都拒 */
  | 'REVIEW_ANSWER_REQUIRED'
  | 'REVIEW_IMAGE_INVALID'
  | 'REVIEW_IMAGE_TOO_LARGE'
  | 'REVIEW_QUESTION_GENERATION_FAILED'
  /** 判定服务不可用：判定「没做成」，不能伪装成答错（D5） */
  | 'REVIEW_JUDGE_UNAVAILABLE'
  /** 判不了（照片不清、答案不完整）：不推进也不重置进度 */
  | 'REVIEW_ANSWER_UNDETERMINED'
  /** 举一反三引用的错题不存在或已失效 */
  | 'REVIEW_MISTAKE_NOT_FOUND'
  | 'REVIEW_PRACTICE_INVALID'
  /** 服务端更正的入参不合法（只接受 CORRECT/WRONG 与固定原因码） */
  | 'REVIEW_CORRECTION_INVALID'

/**
 * 学情对账用的作答快照行（S7 历史回补）：internal 只读，不对 App 开放。
 * 只暴露「投影需要判断的东西」——结论、是否用提示、发生时间、是否已作废，
 * 出题内容与答案一律不带（学情不需要，也不该顺手外泄）。
 */
export interface ReviewAttemptSnapshotRow {
  attemptId: string
  scheduleId: string | null
  mistakeId: string
  knowledgePoint: KnowledgePointView | null
  result: 'CORRECT' | 'WRONG' | 'UNDETERMINED' | null
  hintUsed: boolean
  /** 与事件里的 attemptedAt 同源（判定时间），对账落样本时时间不会漂 */
  attemptedAt: string
  /** 作答创建时间用于判断分类纠正前后；旧版本可能缺失。 */
  createdAt?: string
  /** 终态标记：true 表示已作废，对账不得把它复活成有效样本 */
  invalidated: boolean
}

export interface ListReviewAttemptSnapshotResponse {
  items: ReviewAttemptSnapshotRow[]
  nextCursor: string | null
}

/** 已有判定作答的孩子清单（S7 全量回补用：上线前的孩子可能没有档案事件）。 */
export interface ListReviewAttemptChildrenResponse {
  childIds: string[]
}
