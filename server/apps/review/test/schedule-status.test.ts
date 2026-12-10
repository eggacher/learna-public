/** 调度状态机（AC-028）：非法迁移必须被拒绝，暂停/恢复/取消是对称的。 */
import { describe, expect, it } from 'vitest'
import { canTransition, isPlannable, releasesPlannedSlot } from '../src/reviews/schedule-status'

describe('调度状态机', () => {
  it('正常流转：等待 → 今日已排 → 今日完成 → 次日回落', () => {
    expect(canTransition('AWAITING', 'SCHEDULED_TODAY')).toBe(true)
    expect(canTransition('SCHEDULED_TODAY', 'COMPLETED_TODAY')).toBe(true)
    expect(canTransition('COMPLETED_TODAY', 'AWAITING')).toBe(true)
  })

  it('改判移出是终态：只能被「错题恢复」重新激活', () => {
    expect(canTransition('AWAITING', 'CANCELLED')).toBe(true)
    expect(canTransition('SUSPENDED', 'CANCELLED')).toBe(true)
    expect(canTransition('CANCELLED', 'AWAITING')).toBe(true)
    expect(canTransition('CANCELLED', 'SCHEDULED_TODAY')).toBe(false)
  })

  it('暂停与恢复双向，不能从暂停直接完成', () => {
    expect(canTransition('AWAITING', 'SUSPENDED')).toBe(true)
    expect(canTransition('SCHEDULED_TODAY', 'SUSPENDED')).toBe(true)
    expect(canTransition('SUSPENDED', 'AWAITING')).toBe(true)
    expect(canTransition('SUSPENDED', 'COMPLETED_TODAY')).toBe(false)
  })

  it('自迁移一律拒绝，重复事件不能伪造状态变化', () => {
    for (const status of ['AWAITING', 'SCHEDULED_TODAY', 'COMPLETED_TODAY', 'SUSPENDED', 'CANCELLED'] as const) {
      expect(canTransition(status, status)).toBe(false)
    }
  })

  it('只有 AWAITING 能进排期；暂停与取消都要让出当日名额', () => {
    expect(isPlannable('AWAITING')).toBe(true)
    expect(isPlannable('COMPLETED_TODAY')).toBe(false)
    expect(releasesPlannedSlot('SUSPENDED')).toBe(true)
    expect(releasesPlannedSlot('CANCELLED')).toBe(true)
  })
})
