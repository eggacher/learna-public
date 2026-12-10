/**
 * 调度状态机（AC-028 可追溯的落点在 transition 表，规则集中在这里便于穷举测试）。
 *
 * AWAITING ──排入今日计划──▶ SCHEDULED_TODAY ──有效作答──▶ COMPLETED_TODAY ──跨日──▶ AWAITING
 *     ▲                            │
 *     └──────── 撤销排期 ───────────┘（申诉暂停、计划重排）
 * 任意非终态 ──来源暂停──▶ SUSPENDED ──来源恢复──▶ AWAITING（今日仍到期则回 SCHEDULED_TODAY）
 * 任意非终态 ──改判移出──▶ CANCELLED（终态；错题恢复时同一 scheduleId 回 AWAITING 并重置进度）
 */
export type ReviewScheduleStatus =
  | 'AWAITING'
  | 'SCHEDULED_TODAY'
  | 'COMPLETED_TODAY'
  | 'SUSPENDED'
  | 'CANCELLED'

const ALLOWED: Record<ReviewScheduleStatus, ReviewScheduleStatus[]> = {
  AWAITING: ['SCHEDULED_TODAY', 'SUSPENDED', 'CANCELLED'],
  SCHEDULED_TODAY: ['COMPLETED_TODAY', 'AWAITING', 'SUSPENDED', 'CANCELLED'],
  COMPLETED_TODAY: ['AWAITING', 'SCHEDULED_TODAY', 'SUSPENDED', 'CANCELLED'],
  // 恢复是对称的：暂停中可恢复，也可在暂停中直接被改判移出。
  SUSPENDED: ['AWAITING', 'SCHEDULED_TODAY', 'CANCELLED'],
  // 终态只能被「错题恢复」重新激活（已拍板：恢复同一 scheduleId 并重置进度）。
  CANCELLED: ['AWAITING'],
}

export function canTransition(from: ReviewScheduleStatus, to: ReviewScheduleStatus): boolean {
  if (from === to) return false
  return ALLOWED[from].includes(to)
}

/** 该状态是否参与每日排期：只有 AWAITING 能被排入今日计划。 */
export function isPlannable(status: ReviewScheduleStatus): boolean {
  return status === 'AWAITING'
}

/** 暂停后是否应移出当日计划占位（SUSPENDED/CANCELLED 都必须让出名额）。 */
export function releasesPlannedSlot(status: ReviewScheduleStatus): boolean {
  return status === 'SUSPENDED' || status === 'CANCELLED'
}
