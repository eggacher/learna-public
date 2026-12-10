/**
 * 事件名常量与 payload 类型（S0 首批；随切片增补）。
 * 常量即契约本身，允许存在于类型包；运行时逻辑仍禁止。
 */
import type { EventEnvelope } from './envelope'
import type { KnowledgePointView, MistakeSourceRef, MistakeSourceEligibility } from './mistakes'
import type { TutorMessageRole } from './tutor'

export const EVENT_TYPES = {
  accountReviewLimitChanged: 'account.review-limit-changed.v1',
  accountRegistered: 'account.account-registered.v1',
  accountChildProfileCreated: 'account.child-profile-created.v1',
  taskCreated: 'task.task-created.v1',
  taskCompleted: 'task.task-completed.v1',
  taskRemoved: 'task.task-removed.v1',
  taskDailyCheckInRecorded: 'task.daily-check-in-recorded.v1',
  taskTasksCreatedFromPhoto: 'task.tasks-created-from-photo.v1',
  taskFocusSessionStarted: 'task.focus-session-started.v1',
  taskFocusSessionPausedForHelp: 'task.focus-session-paused-for-help.v1',
  taskFocusSessionFinished: 'task.focus-session-finished.v1',
  gradingPhotoGraded: 'grading.photo-graded.v1',
  gradingAppealSubmitted: 'grading.appeal-submitted.v1',
  gradingAppealResolved: 'grading.appeal-resolved.v1',
  gradingOverturned: 'grading.overturned.v1',
  mistakeCollected: 'mistake.mistake-collected.v1',
  mistakeSourceEligibilityChanged: 'mistake.mistake-source-eligibility-changed.v1',
  mistakeRemovedByOverturning: 'mistake.mistake-removed-by-overturning.v1',
  mistakeRestored: 'mistake.mistake-restored.v1',
  mistakeClassificationCorrected: 'mistake.classification-corrected.v1',
  reviewScheduleCreated: 'review.review-schedule-created.v1',
  reviewAttemptCompleted: 'review.review-attempt-completed.v1',
  reviewHintProvided: 'review.hint-provided-before-submission.v1',
  reviewScheduleCancelled: 'review.review-schedule-cancelled.v1',
  reviewAttemptInvalidated: 'review.review-attempt-invalidated.v1',
  reviewDailyPlanCreated: 'review.daily-plan-created.v1',
  insightWeeklyReportGenerated: 'insight.weekly-report-generated.v1',
  tutorSevereEmotionDetected: 'tutor.severe-emotion-detected.v1',
  tutorChatMessageSent: 'tutor.chat-message-sent.v1',
  materialConfirmed: 'material.confirmed.v1',
  dictationCompleted: 'dictation.completed.v1',
} as const

export interface AccountRegisteredPayload {
  parentId: string
  username: string
}

export interface AccountChildProfileCreatedPayload {
  childId: string
  gradeLevel: string
}

export interface TaskCreatedPayload {
  taskId: string
  childId: string
  title: string
  subject: string
}

/** 自动暂停（切后台/锁屏）与继续不发事件，时长在 Finished 汇总（DDD §4.2）。 */
export interface FocusSessionStartedPayload {
  sessionId: string
  childId: string
  taskId: string
}

export interface FocusSessionPausedForHelpPayload {
  sessionId: string
  childId: string
  taskId: string
}

export interface FocusSessionFinishedPayload {
  sessionId: string
  childId: string
  taskId: string
  focusDurationSec: number
  helpDurationSec: number
}

export interface TasksCreatedFromPhotoPayload {
  childId: string
  taskIds: string[]
}

export type AccountRegisteredEnvelope = EventEnvelope<AccountRegisteredPayload>
export type AccountChildProfileCreatedEnvelope = EventEnvelope<AccountChildProfileCreatedPayload>
export type TaskCreatedEnvelope = EventEnvelope<TaskCreatedPayload>

export type FocusSessionStartedEnvelope = EventEnvelope<FocusSessionStartedPayload>
export type FocusSessionFinishedEnvelope = EventEnvelope<FocusSessionFinishedPayload>

export interface ReviewLimitChangedPayload {
  childId: string
  oldValue: number
  newValue: number
  effectiveFrom: string
}

/**
 * 批改快照：下游（S5）据此同步可查询数据，但**不自动收录错题**。
 * 不含图片地址，避免事件里带走长期有效的访问凭据。
 */
export type GradingPhotoGradedPayload = {
  reportId: string
  childId: string
  /** 模型识别出的学科；识别不了为 null（下游按 null 处理，不要当数学）。 */
  subject: string | null
  taskId: string | null
  frames: {
    frameId: string
    revision: number
    result: string
    question: string
    studentAnswer: string
    explanation: string
    errorReason: string | null
    knowledgePointName: string | null
  }[]
}

/** 申诉创建时发布：下游据此停用该题作为可靠学情证据。 */
export type GradingAppealSubmittedPayload = {
  reportId: string
  childId: string
  frameId: string
  appealId: string
  revision: number
}

/** 复核结束：下游按最终状态恢复资格或保持待确认。 */
export type GradingAppealResolvedPayload = {
  reportId: string
  childId: string
  frameId: string
  appealId: string
  previousResult: string
  newResult: string
  revision: number
}

/**
 * 错误被纠正为正确：下游按原题来源定位错题并移出。
 * 注意实际事件名是 `grading.overturned.v1`，不是 `grading.grading-overturned.v1`。
 */
export type GradingOverturnedPayload = {
  reportId: string
  childId: string
  frameId: string
  appealId: string
  revision: number
}

export type GradingPhotoGradedEnvelope = EventEnvelope<GradingPhotoGradedPayload>
export type GradingAppealSubmittedEnvelope = EventEnvelope<GradingAppealSubmittedPayload>
export type GradingAppealResolvedEnvelope = EventEnvelope<GradingAppealResolvedPayload>
export type GradingOverturnedEnvelope = EventEnvelope<GradingOverturnedPayload>

// --- S5 错题本发布的事件（D1–D6 拍板后落库）---

/** 原知识点已撤销；历史作答仍保留，归属该节点的旧学情证据需重新核对。 */
export type MistakeClassificationCorrectedPayload = {
  correctionId: string
  mistakeId: string
  childId: string
  previousKnowledgePointId: string
  correctedAt: string
  version: number
}

/** 首次正式收录才发；同题重复收录只追加来源映射，不重复发此事件。 */
export type MistakeCollectedPayload = {
  mistakeId: string
  childId: string
  subject: string
  knowledgePoint: KnowledgePointView
  sourceRef: MistakeSourceRef
  /** 孩子确认收录的时刻（ISO UTC）。事件在分类完成后才发，S6 按此字段算 D+1，不随分类延迟漂移。 */
  collectedAt: string
  /** 记录版本，下游防乱序 */
  version: number
}

/**
 * 来源证据的暂停/恢复；合并为一个事件，用 state 区分，避免下游订阅两个近似事件。
 * 只播报受影响的来源，其他有效来源不受牵连。
 */
export type MistakeSourceEligibilityChangedPayload = {
  mistakeId: string
  childId: string
  sourceRef: MistakeSourceRef
  state: Extract<MistakeSourceEligibility, 'ACTIVE' | 'SUSPENDED'>
  /**
   * 整题资格：该错题是否仍有任一 ACTIVE 来源（无则整题暂停，拍板 #6 的汇总语义）。
   * 多来源下一来源暂停不代表整题失效；S6 按此字段分支，不自行回查推断。
   */
  mistakeEligibility: 'ACTIVE' | 'SUSPENDED'
  version: number
}

/** 全部错误证据已撤销，系统移出；S6 取消调度、S7 撤销样本。 */
export type MistakeRemovedByOverturningPayload = {
  mistakeId: string
  childId: string
  sourceRef: MistakeSourceRef
  reason: 'OVERTURNED'
  version: number
}

/** 移出后同题重新确认收录，恢复同一 mistakeId；不能当成普通重复而漏发。 */
export type MistakeRestoredPayload = {
  mistakeId: string
  childId: string
  sourceRef: MistakeSourceRef
  version: number
}

export type MistakeCollectedEnvelope = EventEnvelope<MistakeCollectedPayload>
export type MistakeSourceEligibilityChangedEnvelope = EventEnvelope<MistakeSourceEligibilityChangedPayload>
export type MistakeRemovedByOverturningEnvelope = EventEnvelope<MistakeRemovedByOverturningPayload>
export type MistakeRestoredEnvelope = EventEnvelope<MistakeRestoredPayload>

// --- S6 复习调度发布的事件 ---

/** 新错题建调度；同题重复收录不重复建，幂等靠 childId+mistakeId 唯一约束。 */
export type ReviewScheduleCreatedPayload = {
  scheduleId: string
  childId: string
  mistakeId: string
  /** 首次复习日（上海日历日）；= 收录日 D+1，按 collectedAt 算 */
  firstReviewDate: string
  knowledgePoint: KnowledgePointView | null
  version: number
}

/**
 * 有效作答完成（判定明确的才算）。S7 据此更新近期正确率样本：
 * hintUsed=true 的作答保留记录但不计入样本（AC-062）。
 */
export type ReviewAttemptCompletedPayload = {
  attemptId: string
  scheduleId: string
  childId: string
  mistakeId: string
  result: 'CORRECT' | 'WRONG'
  hintUsed: boolean
  /** 主要复习知识点：本次只更新它（AC-063） */
  knowledgePoint: KnowledgePointView | null
  attemptedAt: string
  /** 作答创建时刻；用于识别纠正前创建、纠正后才判定的作答。 */
  attemptCreatedAt?: string
}

/** 首次提交前看过提示；与 attempt-completed 的 hintUsed 互为印证，供 S7 排障。 */
export type ReviewHintProvidedPayload = {
  attemptId: string
  scheduleId: string
  childId: string
  mistakeId: string
}

/** 改判移出导致调度取消。reason 固定枚举，破坏性变更升 v2（D6）。 */
export type ReviewScheduleCancelledPayload = {
  scheduleId: string
  childId: string
  mistakeId: string
  reason: 'MISTAKE_REMOVED_BY_OVERTURNING' | 'MISTAKE_CANCELLED'
  version: number
}

/** 作答作废：改判、判定更正、生成题有问题都会作废，不计进度。 */
export type ReviewAttemptInvalidatedPayload = {
  attemptId: string
  scheduleId: string
  childId: string
  mistakeId: string
  knowledgePoint: KnowledgePointView | null
  /** CORRECTED：判定被服务端更正；GENERATION_INVALID：生成题本身有问题 */
  reason: 'CORRECTED' | 'GENERATION_INVALID'
}

/**
 * 每日计划已生成（S9 当日 16:30 复习提醒的上游契约）。
 * plannedCount 是受上限约束后真正排进计划的题数；0 也发——S6 不判断要不要推，
 * 「今天没题」交给 S9 自己过滤，消费方不必反推「没收到=没题」。
 */
export type ReviewDailyPlanCreatedPayload = {
  childId: string
  /** 上海日历日 */
  planDate: string
  plannedCount: number
  version: number
}

// --- S7 学情与周报发布的事件 ---

/**
 * 周报生成完成。S9 据此推送提醒；hasSevereEmotionAlert 首版恒 false，
 * S8 补齐情绪事件后由周报侧重新计算。事件里只放定位信息，明细由 App 回查接口取。
 */
export type InsightWeeklyReportGeneratedPayload = {
  reportId: string
  childId: string
  weekRange: { weekStart: string; weekEnd: string }
  hasSevereEmotionAlert: boolean
  version: number
}

export type InsightWeeklyReportGeneratedEnvelope = EventEnvelope<InsightWeeklyReportGeneratedPayload>

export type ReviewScheduleCreatedEnvelope = EventEnvelope<ReviewScheduleCreatedPayload>
export type ReviewAttemptCompletedEnvelope = EventEnvelope<ReviewAttemptCompletedPayload>
export type ReviewHintProvidedEnvelope = EventEnvelope<ReviewHintProvidedPayload>
export type ReviewScheduleCancelledEnvelope = EventEnvelope<ReviewScheduleCancelledPayload>
export type ReviewAttemptInvalidatedEnvelope = EventEnvelope<ReviewAttemptInvalidatedPayload>
export type ReviewDailyPlanCreatedEnvelope = EventEnvelope<ReviewDailyPlanCreatedPayload>

// --- S8 小书童发布的事件 ---

/**
 * 孩子消息命中重度情绪/安全信号（PRD 4.6、拍板 #4：SEVERE 固定模板短路后发布）。
 * 不带消息原文——S7 周报只温和提示「本周出现过」，不引用孩子原话（PRD 4.6/第 6 章）。
 */
export type TutorSevereEmotionDetectedPayload = {
  sessionId: string
  childId: string
  messageId: string
  /** 恒为 SEVERE：只有重度触发本事件，MILD 不进周报；要扩展语义升 v2（D6） */
  signalLevel: 'SEVERE'
  /** 分档结论时刻（ISO UTC），S7 周报按周归属 */
  detectedAt: string
}

/**
 * 拍板 #9：首版暂缓发布（无消费者），类型进 contracts 备用（DDD §7.1 有定义）。
 * 事件里只放定位信息，不带消息原文。
 */
export type TutorChatMessageSentPayload = {
  sessionId: string
  childId: string
  messageId: string
  role: TutorMessageRole
  createdAt: string
}

export type TutorSevereEmotionDetectedEnvelope = EventEnvelope<TutorSevereEmotionDetectedPayload>
export type TutorChatMessageSentEnvelope = EventEnvelope<TutorChatMessageSentPayload>

// --- S13 教辅资料/听写发布的事件 ---

/**
 * 资料确认入库（冻结 + 触发索引）。修改率统计（评价体系录入层）靠它做分母分子：
 * 确认时快照条目数，修改数由确认前 PATCH 埋点累计；不放条目明细（消费方不需要）。
 */
export type MaterialConfirmedPayload = {
  materialId: string
  childId: string
  sectionCount: number
  entryCount: number
  confirmedAt: string
}

/** 听写完成（在线层评价：采纳率/完成率的统计源）。判分明细不进事件，需要时回查 task。 */
export type DictationCompletedPayload = {
  taskId: string
  childId: string
  materialId: string
  wordCount: number
  correctCount: number
  completedAt: string
}

export type MaterialConfirmedEnvelope = EventEnvelope<MaterialConfirmedPayload>
export type DictationCompletedEnvelope = EventEnvelope<DictationCompletedPayload>
