/**
 * 指纹规范化的单元测试（拍板 1）：既要合并「同一道题的不同写法」，
 * 又要保证数字、否定词、图表差异不会被抹平 —— 后者比漏合并更危险。
 */
import { describe, expect, it } from 'vitest'
import { fingerprintOf, normalizeQuestion } from '../src/mistakes/fingerprint'

describe('题目指纹', () => {
  it('题号与空白不影响同题判定', () => {
    expect(normalizeQuestion('1. 12 × 8 = ▢')).toBe(normalizeQuestion('12×8=▢'))
    expect(normalizeQuestion('（2）3/4 + 1/4')).toBe(normalizeQuestion('3/4+1/4'))
    expect(normalizeQuestion('第4题 求面积')).toBe(normalizeQuestion('求面积'))
  })

  it('全角与半角视为同一题', () => {
    expect(normalizeQuestion('１２×８')).toBe(normalizeQuestion('12×8'))
  })

  it('数字不同即不同题', () => {
    expect(fingerprintOf('12 × 8 = ▢', false)).not.toBe(fingerprintOf('12 × 9 = ▢', false))
  })

  it('否定词不同即不同题', () => {
    expect(fingerprintOf('下面各数中不是质数的是', false)).not.toBe(
      fingerprintOf('下面各数中是质数的是', false),
    )
  })

  it('有图与无图不合并', () => {
    expect(fingerprintOf('求阴影部分面积', true)).not.toBe(fingerprintOf('求阴影部分面积', false))
  })

  it('单位与括号条件保留在指纹里', () => {
    expect(fingerprintOf('每支 3 元（不含税）', false)).not.toBe(
      fingerprintOf('每支 3 元（含税）', false),
    )
    expect(fingerprintOf('长 5 米', false)).not.toBe(fingerprintOf('长 5 厘米', false))
  })
})
