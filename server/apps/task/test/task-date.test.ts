/** 验证上海日历日的跨日和跨年边界。 */
import { describe, expect, it } from 'vitest'
import { todayShanghai as taskDate } from '@server/clock'

describe('任务上海日期', () => {
  it('在上海零点而非 UTC 零点切换日期', () => {
    expect(taskDate(new Date('2026-01-01T15:59:59.999Z'))).toBe('2026-01-01')
    expect(taskDate(new Date('2026-01-01T16:00:00.000Z'))).toBe('2026-01-02')
  })

  it('按上海时间跨年', () => {
    expect(taskDate(new Date('2026-12-31T15:59:59.999Z'))).toBe('2026-12-31')
    expect(taskDate(new Date('2026-12-31T16:00:00.000Z'))).toBe('2027-01-01')
  })
})
