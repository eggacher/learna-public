/**
 * 每日计划的排序与截断（AC-025 上限、AC-026 积压不叠加）。
 * 排序规则来自卡内技术项 #2：最久到期优先 → 首次复习日早的优先 → id 稳定排序。
 */
import { describe, expect, it } from 'vitest'
import { selectForToday } from '../src/reviews/plan.service'

const candidate = (id: string, nextReviewDate: string, firstReviewDate = '2026-10-01') => ({
  id,
  nextReviewDate,
  firstReviewDate,
})

describe('每日计划排序与截断', () => {
  it('AC-025 只取上限内的数量，不足不凑题', () => {
    const picked = selectForToday([candidate('s1', '2026-11-01'), candidate('s2', '2026-11-01')], 1)
    expect(picked).toHaveLength(1)

    expect(selectForToday([candidate('s1', '2026-11-01')], 5)).toHaveLength(1)
    expect(selectForToday([], 5)).toEqual([])
    expect(selectForToday([candidate('s1', '2026-11-01')], 0)).toEqual([])
  })

  it('AC-026 积压按最久到期优先，不按入库先后', () => {
    const picked = selectForToday(
      [
        candidate('newer', '2026-11-03'),
        candidate('oldest', '2026-10-20'),
        candidate('middle', '2026-11-01'),
      ],
      2,
    )
    expect(picked.map((item) => item.id)).toEqual(['oldest', 'middle'])
  })

  it('同日到期按首次复习日先后，再按 id 稳定排序', () => {
    const picked = selectForToday(
      [
        candidate('b', '2026-11-01', '2026-10-05'),
        candidate('a', '2026-11-01', '2026-10-05'),
        candidate('early', '2026-11-01', '2026-10-02'),
      ],
      3,
    )
    expect(picked.map((item) => item.id)).toEqual(['early', 'a', 'b'])
  })

  it('不修改入参数组：排序返回新数组，重跑不改变原顺序', () => {
    const input = [candidate('b', '2026-11-02'), candidate('a', '2026-11-01')]
    selectForToday(input, 2)
    expect(input.map((item) => item.id)).toEqual(['b', 'a'])
  })
})
