/**
 * 分档纯函数的全分支用例（AC-051、AC-060）。
 * 这些是「孩子看到的状态准不准」的唯一防线：投影写错、算错、四舍五入错，孩子侧只表现为
 * 「明明是 60% 却写需要加强」这类难以复现的怪现象。
 */
import { describe, expect, it } from 'vitest'
import {
  MASTERY_MIN_SAMPLES,
  calculateMastery,
  classifyAccuracy,
  recentWindow,
  type MasterySampleInput,
} from '../src/insights/mastery-calculator'

let clock = new Date('2026-11-01T00:00:00Z').getTime()

/** 造样本：默认每次往前推 1 分钟，保证 attemptedAt 严格递减（后造的更新）。 */
function sample(correct: boolean, at?: Date): MasterySampleInput {
  clock += 60_000
  return { correct, attemptedAt: at ?? new Date(clock) }
}

function samples(pattern: boolean[]): MasterySampleInput[] {
  return pattern.map((correct) => sample(correct))
}

describe('近期复习正确率分档', () => {
  it('AC-060 少于 3 次数据不足：不给正确率，附实际样本数', () => {
    expect(MASTERY_MIN_SAMPLES).toBe(3)

    const zero = calculateMastery([])
    expect(zero.level).toBe('INSUFFICIENT_DATA')
    expect(zero.recentAccuracy).toBeNull()
    expect(zero.sampleCount).toBe(0)

    const one = calculateMastery(samples([true]))
    expect(one.level).toBe('INSUFFICIENT_DATA')
    expect(one.recentAccuracy).toBeNull()
    expect(one.sampleCount).toBe(1)

    const two = calculateMastery(samples([true, false]))
    expect(two.level).toBe('INSUFFICIENT_DATA')
    expect(two.recentAccuracy).toBeNull()
    expect(two.sampleCount).toBe(2)
  })

  it('AC-060 3 次起按现有记录分档：3 次全对是表现稳定，3 次错 1 次是正在巩固', () => {
    const stable = calculateMastery(samples([true, true, true]))
    expect(stable.level).toBe('STABLE')
    expect(stable.recentAccuracy).toBeCloseTo(1, 10)
    expect(stable.sampleCount).toBe(3)

    // 2/3 ≈ 0.667：落在「正在巩固」区间
    const consolidating = calculateMastery(samples([true, true, false]))
    expect(consolidating.level).toBe('CONSOLIDATING')
    expect(consolidating.recentAccuracy).toBeCloseTo(2 / 3, 10)

    // 1/3 ≈ 0.333：需要加强
    const needs = calculateMastery(samples([true, false, false]))
    expect(needs.level).toBe('NEEDS_IMPROVEMENT')
    expect(needs.recentAccuracy).toBeCloseTo(1 / 3, 10)
  })

  it('AC-060 超过 5 次只看最近 5 次：更早的记录不拉低当前状态', () => {
    // 先错 4 次，后对 5 次；只看最近 5 次 → 100% 表现稳定
    const verdict = calculateMastery(samples([false, false, false, false, true, true, true, true, true]))
    expect(verdict.level).toBe('STABLE')
    expect(verdict.recentAccuracy).toBeCloseTo(1, 10)
    expect(verdict.sampleCount).toBe(5)
  })

  it('AC-060 4 次按 4 次算：不因为「不足 5 次」就退回数据不足', () => {
    const verdict = calculateMastery(samples([true, true, true, false]))
    expect(verdict.sampleCount).toBe(4)
    expect(verdict.recentAccuracy).toBeCloseTo(0.75, 10)
    expect(verdict.level).toBe('CONSOLIDATING')
  })

  it('AC-060 边界按未四舍五入数值判定：恰好 60% 是正在巩固、恰好 80% 是表现稳定', () => {
    expect(classifyAccuracy(0.6)).toBe('CONSOLIDATING')
    expect(classifyAccuracy(0.8)).toBe('STABLE')
    // 四舍五入后会变成 60% / 80%，但真实值没过线 —— 不能被「显示值」抬高
    expect(classifyAccuracy(0.5999)).toBe('NEEDS_IMPROVEMENT')
    expect(classifyAccuracy(0.7999)).toBe('CONSOLIDATING')
  })

  it('AC-051 全错也是有效分档（不是数据不足）：需要加强、正确率 0', () => {
    const verdict = calculateMastery(samples([false, false, false, false, false]))
    expect(verdict.level).toBe('NEEDS_IMPROVEMENT')
    expect(verdict.recentAccuracy).toBe(0)
    expect(verdict.sampleCount).toBe(5)
  })

  it('窗口按作答时间从新到旧取，与传入顺序无关', () => {
    const older = [sample(false), sample(false)]
    const newer = [sample(true), sample(true), sample(true)]
    const shuffled = [newer[1]!, older[0]!, newer[2]!, older[1]!, newer[0]!]
    const window = recentWindow(shuffled, 3)
    expect(window.every((item) => item.correct)).toBe(true)
  })
})
