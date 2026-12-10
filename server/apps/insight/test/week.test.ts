/**
 * 周窗口计算（AC-033、AC-046）：周报的「上一周」算错一天，整份报告的数字就全错。
 * 这里把边界全部钉死：周一清晨、周日深夜、跨月、跨年。
 */
import { describe, expect, it } from 'vitest'
import { addDays, dateOfDay, dayOf, mondayOf, previousWeekStart, weekRangeOf, weekWindowOf } from '../src/insights/week'

describe('周报时间窗', () => {
  it('周一 06:00 生成时，算出来的就是「昨天结束的那一周」', () => {
    // 2026-11-02 是周一；06:00 生成 → 刚结束的一周是 2026-10-26 ~ 2026-11-01
    const mondayMorning = new Date('2026-11-02T06:00:00+08:00')
    expect(previousWeekStart(mondayMorning)).toBe('2026-10-26')
    const range = weekRangeOf(previousWeekStart(mondayMorning))
    expect(range).toEqual({ weekStart: '2026-10-26', weekEnd: '2026-11-01' })
  })

  it('周日深夜仍算「同一周」：不会提前把还没结束的一周算进去', () => {
    // 2026-11-01 是周日 23:59（上海）→ 所在周是 10-26 ~ 11-01，上一周是 10-19 ~ 10-25
    const sundayNight = new Date('2026-11-01T23:59:00+08:00')
    expect(previousWeekStart(sundayNight)).toBe('2026-10-19')
  })

  it('跨月与跨年边界：1 月 1 日所在周的上一周落在去年', () => {
    // 2027-01-01 是周五 → 所在周 2026-12-28 起，上一周 2026-12-21
    expect(previousWeekStart(new Date('2027-01-01T06:00:00+08:00'))).toBe('2026-12-21')
  })

  it('周一为一周之始：周日的 mondayOf 是前一个周一', () => {
    expect(dayOf(mondayOf(dateOfDay('2026-11-01')))).toBe('2026-10-26')
    expect(dayOf(mondayOf(dateOfDay('2026-11-02')))).toBe('2026-11-02')
  })

  it('时间窗左闭右开：包含周一一整天，不含下周一零点', () => {
    const { start, end } = weekWindowOf('2026-10-19')
    expect(start.toISOString()).toBe('2026-10-19T00:00:00.000Z')
    expect(end.toISOString()).toBe('2026-10-26T00:00:00.000Z')
    expect(dayOf(addDays(start, 6))).toBe('2026-10-25')
  })
})
