/**
 * SM-2 纯函数规格（AC-027）：相同历史与参数下，有效正确延长间隔、有效错误缩短。
 * 用例名对齐卡内技术项 #1 的参数表，改参数时先改这里。
 */
import { describe, expect, it } from 'vitest'
import {
  applyOutcome,
  addDays,
  firstReviewDateOf,
  INITIAL_SM2,
  MAX_EASE,
  MAX_INTERVAL_DAYS,
  MIN_EASE,
  nextReviewDate,
} from '../src/reviews/sm2'

describe('SM-2 适配调度', () => {
  it('AC-027 有效正确：间隔按 3 → 7 → 旧间隔×EF 阶梯延长', () => {
    const first = applyOutcome(INITIAL_SM2, 'CORRECT')
    expect(first.intervalDays).toBe(3)

    const second = applyOutcome(first, 'CORRECT')
    expect(second.intervalDays).toBe(7)

    const third = applyOutcome(second, 'CORRECT')
    // 第三次起按 旧间隔 7 × EF（2.5 → +0.1 两次 = 2.7）取整
    expect(third.intervalDays).toBe(Math.round(7 * third.easeFactor))
    expect(third.intervalDays).toBeGreaterThan(second.intervalDays)
  })

  it('AC-027 有效错误：repetition 归零、间隔回 1 天、EF 减 0.2', () => {
    const progressed = applyOutcome(applyOutcome(INITIAL_SM2, 'CORRECT'), 'CORRECT')
    const wrong = applyOutcome(progressed, 'WRONG')

    expect(wrong.repetition).toBe(0)
    expect(wrong.intervalDays).toBe(1)
    expect(wrong.easeFactor).toBe(Number((progressed.easeFactor - 0.2).toFixed(2)))
  })

  it('间隔上限 60 天，EF 夹在 [1.3, 2.8]', () => {
    let state = { repetition: 10, easeFactor: MAX_EASE, intervalDays: 60 }
    state = applyOutcome(state, 'CORRECT')
    expect(state.intervalDays).toBe(MAX_INTERVAL_DAYS)
    expect(state.easeFactor).toBe(MAX_EASE)

    let low = { repetition: 0, easeFactor: MIN_EASE, intervalDays: 1 }
    // 连续答错不会把 EF 压到下限以下
    for (let index = 0; index < 5; index += 1) low = applyOutcome(low, 'WRONG')
    expect(low.easeFactor).toBe(MIN_EASE)
  })

  it('答错后再答对从阶梯起步，不继承历史长间隔', () => {
    const deep = { repetition: 5, easeFactor: 2.6, intervalDays: 40 }
    const wrong = applyOutcome(deep, 'WRONG')
    const back = applyOutcome(wrong, 'CORRECT')
    expect(back.intervalDays).toBe(3)
  })

  it('上海日历日加天数跨月跨年，不依赖服务器本地时区', () => {
    expect(addDays('2026-10-31', 1)).toBe('2026-11-01')
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
  })

  it('首次复习日 = 收录次日（D+1），下次复习日 = 作答日 + 间隔', () => {
    expect(firstReviewDateOf('2026-10-31')).toBe('2026-11-01')
    expect(nextReviewDate('2026-11-01', 3)).toBe('2026-11-04')
  })
})
