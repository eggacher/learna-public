/**
 * S7 学情与周报的对外形状。
 * 学情是「近期复习正确率 + 状态分档」的投影，周报是上周统计的快照；两者对 App 只读。
 */
import type { KnowledgePointView, MistakeSubject } from './mistakes'

/** 最近收录错题的分布线索，不代表完整能力或考试丢分。 */
export interface WeakPointSummaryItem {
  knowledgePointId: string
  label: string
  count: number
  lastSevenDaysCount: number
  recentAccuracy?: number
  sampleCount: number
}

export interface WeakPointSummaryResponse {
  summary: string
  totalCount: number
  unclassifiedCount: number
  items: WeakPointSummaryItem[]
  generatedAt: string
}

/**
 * AI 推断的错因线索（学情页单列，不进周报）。
 *
 * 拍题来源没有批改证据，错因由模型看原图推断；推断有噪声，展示层必须标注「尚未验证」，
 * 并带上样本数与日期跨度，不得当成批改结论或写进周报。
 */
export interface ErrorInferenceClueErrorType {
  /** 固定大之一：概念理解错误 / 审题错误 / 方法选择错误 / 漏情况 / 步骤不完整 / 计算错误 / 其他 */
  errorType: string
  count: number
}

export interface ErrorInferenceClueKnowledgePoint {
  knowledgePointId: string
  label: string
  /** 该知识点下推断出结果的错题数（也是样本数：一条错题一个推断样本） */
  count: number
  errorTypes: ErrorInferenceClueErrorType[]
  /** 样本最早与最晚的收录日，用来提示「是不是同一天的一批题」 */
  firstCollectedAt: string
  lastCollectedAt: string
}

export interface ErrorInferenceClueCategory {
  /** 知识点大类：数与代数 / 图形与几何 / 统计与概率 … */
  category: string
  count: number
  knowledgePoints: ErrorInferenceClueKnowledgePoint[]
}

export interface ErrorInferenceClueResponse {
  windowDays: number
  generatedAt: string
  /** 窗口内有推断结果的错题总数 */
  totalCount: number
  /** 有推断但还没归类的题数：不猜标签，单独给数 */
  unclassifiedCount: number
  categories: ErrorInferenceClueCategory[]
}

/**
 * 掌握状态分档。INSUFFICIENT_DATA 是**结论不是故障**：有效样本不足 3 次时如实说「数据不足」，
 * 此时不返回 recentAccuracy，展示层不得补占位百分比（AC-051、AC-060）。
 */
export type InsightLevel = 'INSUFFICIENT_DATA' | 'NEEDS_IMPROVEMENT' | 'CONSOLIDATING' | 'STABLE'

export interface KnowledgePointInsight {
  knowledgePointId: string
  subject: MistakeSubject
  category: string
  topic: string
  label: string
  level: InsightLevel
  /**
   * 近期复习正确率 = 有效答对 ÷ 有效作答（0–1，未四舍五入，展示层自己决定怎么显示）。
   * 数据不足或还没有样本时缺省——它是近期表现，不是「掌握度 X%」。
   */
  recentAccuracy?: number
  /** 进入分档的有效样本数（最多 5 条，但少于 3 条时 level 恒为 INSUFFICIENT_DATA） */
  sampleCount: number
  /** 已收录错题数：仅作线索（「这类题收录得多」），不据此判断能力 */
  collectedMistakeCount: number
}

export interface KnowledgePointInsightList {
  items: KnowledgePointInsight[]
  generatedAt: string
}

/** 四类任务计数；移除不算完成（PRD 6.4）。长期任务不设计划日期，不进这四类。 */
export interface WeeklyTaskSummary {
  /** 按期完成：完成时间落在本周，且完成日不晚于计划日 */
  onTimeCompleted: number
  /** 延期完成：完成时间落在本周，但晚于计划日（含上周的作业这周补完） */
  overdueCompleted: number
  /** 已移除：本周被移除的任务，不计入任何完成数 */
  removed: number
  /** 未完成：计划日在本周、到周末仍未完成的（跨周补做也留在上周，不改写） */
  incomplete: number
}

export interface WeeklyMistakeSummary {
  /** 本周收录的错题数 */
  collected: number
  /** 本周因改判移出的错题数 */
  removedByOverturning: number
}

export interface WeeklyReviewSummary {
  /** 本周提交的作答（含用过提示、判定不明确的） */
  attempted: number
  /** 其中判定为正确的 */
  correct: number
  /** 其中提交前用过 App 内提示的（保留记录但不进学情样本，AC-062） */
  hintUsed: number
}

export interface WeeklyWeekRange {
  /** 上周周一（上海日历日，YYYY-MM-DD） */
  weekStart: string
  /** 上周周日（含当天，YYYY-MM-DD） */
  weekEnd: string
}

/** 周报里的薄弱点：只取有证据的，数据不足的不进（PRD 6.4「有证据支持的薄弱知识点」）。 */
export interface WeeklyWeakPoint {
  knowledgePoint: Pick<KnowledgePointView, 'knowledgePointId' | 'subject' | 'category' | 'topic' | 'label'>
  level: Extract<InsightLevel, 'NEEDS_IMPROVEMENT' | 'CONSOLIDATING'>
  recentAccuracy: number
  sampleCount: number
}

export interface WeeklyReportView {
  reportId: string
  childId: string
  weekRange: WeeklyWeekRange
  taskSummary: WeeklyTaskSummary
  /** 专注用时（分钟，不含求助时长） */
  focusMinutes: number
  mistakeSummary: WeeklyMistakeSummary
  reviewSummary: WeeklyReviewSummary
  weakPoints: WeeklyWeakPoint[]
  /** 长期任务本周打卡次数：不进四类计数（没有计划日期就没有「按期/延期」可比） */
  dailyCheckInCount: number
  /** 下周建议：首版为规则模板拼装，不是模型生成（拍板 #3） */
  suggestion: string
  /** 重度情绪/安全信号提示；首版恒 false，S8 补齐后才有真值 */
  hasSevereEmotionAlert: boolean
  generatedAt: string
}

export interface ListWeeklyReportsResponse {
  items: WeeklyReportView[]
  nextCursor: string | null
}

// --- task 服务的内部周统计（拍板 #5：口径由持有 planDate 与延期状态机的 task 计算）---

/**
 * `GET /internal/children/{childId}/task-weekly-summary?weekStart=` 的返回。
 * insight 不重建任务状态机，只做汇总与展示口径。
 */
export interface TaskWeeklySummary {
  taskSummary: WeeklyTaskSummary
  /** 长期任务（type=DAILY）本周打卡次数：单列，不混进四类 */
  dailyCheckInCount: number
  /** 专注用时（不含求助），已按分钟取整前保留秒数，由 insight 决定展示口径 */
  focusSeconds: number
}
