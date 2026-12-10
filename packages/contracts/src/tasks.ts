/**
 * S2 任务接口的共享类型；运行时校验由任务服务负责。
 * 学科清单是常量契约（BUG-001 拍板 2026-12-02，同 EVENT_TYPES 的先例）：前后端共用一份，
 * 不在各自的三目运算符里各写一遍——之前任何未命中三科的值都会静默变成「英语」。
 * aliases 是作业登记本上的简称与旧称，供拍照识别与手动输入归一。
 */
export const TASK_SUBJECTS = [
  { value: 'MATH', label: '数学', aliases: ['数'] },
  { value: 'CHINESE', label: '语文', aliases: ['语'] },
  { value: 'ENGLISH', label: '英语', aliases: ['英'] },
  { value: 'MORALITY', label: '道法', aliases: ['道', '道德与法治', '政治', '思品'] },
  { value: 'HISTORY', label: '历史', aliases: ['历'] },
  { value: 'GEOGRAPHY', label: '地理', aliases: ['地'] },
  { value: 'PHYSICS', label: '物理', aliases: ['物'] },
  { value: 'CHEMISTRY', label: '化学', aliases: ['化'] },
  { value: 'BIOLOGY', label: '生物', aliases: ['生'] },
  { value: 'OTHER', label: '其他', aliases: [] },
] as const
export type TaskSubject = (typeof TASK_SUBJECTS)[number]['value']
export const TASK_SUBJECT_VALUES: readonly TaskSubject[] = TASK_SUBJECTS.map((subject) => subject.value)

export type TaskType = 'REGULAR' | 'DAILY' | 'DICTATION'
export type TaskStatus = 'PENDING' | 'DONE' | 'OVERDUE_PENDING' | 'OVERDUE_DONE' | 'REMOVED'

export interface CreateTaskRequest {
  title: string
  subject: TaskSubject
  type?: TaskType
  estimatedMinutes?: number | null
  reminderTime?: string | null
}

/** 有设备占用时完成任务必须携带当前凭据；没有占用可不传。 */
export interface CompleteTaskRequest {
  leaseId?: string
}

/** 调整预计用时：专注未开始（无任一设备活占用）才允许。 */
export interface UpdateTaskRequest {
  estimatedMinutes: number
}

export interface TaskView {
  taskId: string
  childId: string
  title: string
  subject: TaskSubject
  type: TaskType
  status: TaskStatus
  planDate: string | null
  estimatedMinutes: number | null
  reminderTime: string | null
  completedAt: string | null
  createdAt: string
  /** 听写载荷（S13）：仅 DICTATION 类型携带，孩子端据此进听写界面 */
  dictation?: DictationTaskDetail
}

export interface TodayTasksResponse {
  overdue: TaskView[]
  today: TaskView[]
  daily: TaskView[]
  done: TaskView[]
}

/** 听写词表快照（S13 D 步）：建任务时从词表卡片冻结，完成后回传逐词对错。
 * S14 词句混排：每条自带 kind（缺省继承顶层 kind，兼容 S13 存量快照）。 */
export interface DictationWordSnapshot {
  entryId: string
  word: string
  meaning: string
  kind?: 'WORD' | 'PHRASE' | 'SENTENCE'
}

export interface DictationTaskPayload {
  materialId: string
  materialTitle: string
  sectionId: string
  sectionLabel: string
  kind: 'WORD' | 'PHRASE' | 'SENTENCE'
  words: DictationWordSnapshot[]
}

/** 点「开始听写」：用词表卡片快照建 DICTATION 任务；同板块未完成时幂等返回既有任务。
 * kind 缺省 WORD；words[].kind 每条可自带（S14 词句混排）。 */
export interface CreateDictationTaskRequest {
  materialId: string
  materialTitle: string
  sectionId: string
  sectionLabel: string
  kind?: DictationTaskPayload['kind']
  words: DictationWordSnapshot[]
  /** 解惑工具听写不进入作业列表；缺省保留旧任务语义。 */
  standalone?: boolean
}

export interface DictationTaskCreated {
  taskId: string
  reused: boolean
}

/** 听写页独立读取词表，避免依赖作业列表。 */
export interface DictationRecordView {
  taskId: string
  childId: string
  status: TaskStatus
  standalone: boolean
  dictation: DictationTaskDetail
}

/** 听写结果回传（打字自测）：逐词对错由客户端规则判分（精确+大小写/连字符/空格容错，不调 LLM）。
 * source 标记判分来源：client=App 规则判，vlm=纸笔拍照由服务端转写+判。 */
export interface DictationResultRequest {
  results: { entryId: string; answer: string; correct: boolean; source?: 'client' | 'vlm' }[]
}

export interface DictationResultResponse {
  taskId: string
  wordCount: number
  correctCount: number
  status: TaskStatus
}

/** 纸笔听写拍照批改（S14）：照片+有序词表 → VLM 逐位转写 → 服务端规则判对 → 直接交卷。
 * 判分纪律：VLM 只认字不判对（对齐 ADR-0002 判题一致性精神），对错由服务端规则定。 */
export interface DictationGradeResponse {
  taskId: string
  wordCount: number
  correctCount: number
  status: TaskStatus
  /** 逐词成绩：written=VLM 转写的孩子手写内容（原样保留拼写错误） */
  results: { entryId: string; word: string; meaning: string; written: string; correct: boolean }[]
}

/** 任务详情的听写载荷：仅 DICTATION 类型携带。 */
export interface DictationTaskDetail {
  payload: DictationTaskPayload
  /** 已提交过的逐词结果（重开回看）；未提交过为 null */
  lastResult: { entryId: string; answer: string; correct: boolean; source?: 'client' | 'vlm' }[] | null
}

/** 专注会话状态机：RUNNING ↔ PAUSED / PAUSED_FOR_HELP → FINISHED（终态）。 */
export type FocusSessionState = 'RUNNING' | 'PAUSED' | 'PAUSED_FOR_HELP' | 'FINISHED'

/** 暂停原因：BACKGROUND/LOCK 由 App 生命周期触发，HELP 由任务内求助触发。 */
export type FocusPauseReason = 'BACKGROUND' | 'LOCK' | 'HELP'

export interface StartFocusSessionRequest {
  deviceId: string
  plannedMinutes?: number
}

/**
 * 暂停/继续/结束共用的请求体：seq 由客户端按会话内顺序递增分配，
 * 供服务端识别重试（同 seq 同动作幂等）与切后台补报的乱序重放。
 */
export interface FocusTransitionRequest {
  seq: number
  occurredAt?: string
  deviceId?: string
}

export interface PauseFocusSessionRequest extends FocusTransitionRequest {
  reason: FocusPauseReason
}

export interface FocusSessionView {
  sessionId: string
  taskId: string
  childId: string
  deviceId: string
  state: FocusSessionState
  startedAt: string
  finishedAt: string | null
  plannedMinutes: number | null
  /** 收口后为结算值；会话进行中按迁移日志现算，供 App 被杀后重建显示。 */
  focusDurationSec: number
  helpDurationSec: number
}

export interface OccupancyHeartbeatResponse {
  expiresAt: string
}

/** 开始专注同时拿到占用凭据：后续完成/移除任务要带上它证明是本设备在操作。 */
export interface StartFocusSessionResponse extends FocusSessionView {
  leaseId: string
}

/** 近七天已收口、有计划时长的轮次统计；缺少计划时长的历史轮次不参与比值。 */
export interface FocusAchievementResponse {
  plannedSeconds: number
  focusSeconds: number
  sessionCount: number
  missingPlanCount: number
  achievementRate?: number
  measuredAt: string
}

/**
 * 每日任务状态使用当前事实，不伪装成当日历史快照。
 * IN_PROGRESS：当天有还没收口的专注会话——孩子正在做，或离开后没收口。
 */
export type DailyReportStatus =
  | 'PENDING'
  | 'IN_PROGRESS'
  | 'INCOMPLETE'
  | 'DONE'
  | 'OVERDUE_DONE'
  | 'REMOVED'
  | 'CHECKED_IN'
  | 'NOT_CHECKED_IN'

export interface DailyTaskReportItem {
  taskId: string
  title: string
  subject: TaskSubject
  type: TaskType
  status: DailyReportStatus
  completedAt: string | null
  /** 当天实际开始：最早一次专注会话，家长修正后以修正值为准；从未开始为 null */
  startedAt: string | null
  /** 当天实际结束：完成时刻或最后一次会话结束，修正优先；还没结束为 null */
  endedAt: string | null
  /** 起止时刻是不是家长人工修正过的（页面要标出来，不冒充系统记录） */
  timeCorrected: boolean
  focusSeconds: number
  sessionCount: number
}

export interface DailyTaskReportResponse {
  date: string
  items: DailyTaskReportItem[]
  measuredAt: string
}

/** 人工修正某天某项任务的实际起止；两端都为 null 表示恢复自动记录。 */
export interface TaskTimeCorrectionRequest {
  /** 上海日历日 YYYY-MM-DD */
  date: string
  startedAt: string | null
  endedAt: string | null
}

/** 专注记录与同一时刻计算的累计值。 */
export interface FocusHistoryResponse {
  items: FocusSessionView[]
  nextCursor: string | null
  focusDurationSec: number
  sessionCount: number
  measuredAt: string
}
