/**
 * 独立解题的核对规则（S34）：算式必须精确算出给的答案，但允许算式里出现题面以外的数字。
 *
 * 放宽的理由写在 math-verification.ts 的头注释里：鸡兔同笼一类题的正确解法本来就要用到
 * 「鸡 2 只脚、兔 4 只脚」这种常识数，要求数字全部来自题面等于把这类题判死。
 */
import { describe, expect, it } from 'vitest'
import { verifySolvedMath } from './math-verification'

describe('S34 解题核对', () => {
  it('算式用到题面以外的数字也能通过（鸡兔同笼）', () => {
    const solved = {
      answerable: true,
      results: [
        { label: '鸡的只数', value: '23', formula: '(35*4-94)/(4-2)', final: true },
        { label: '兔的只数', value: '12', formula: '35-(35*4-94)/(4-2)', final: true },
      ],
    }
    const verified = verifySolvedMath(solved)
    expect(verified.ok).toBe(true)
    if (verified.ok) {
      expect(verified.values.map((entry) => entry.label)).toEqual(['鸡的只数', '兔的只数'])
    }
  })

  it('算式算出的数不等于答案：不通过', () => {
    const solved = {
      answerable: true,
      results: [{ label: '鸡的只数', value: '24', formula: '(35*4-94)/(4-2)', final: true }],
    }
    expect(verifySolvedMath(solved)).toMatchObject({ ok: false, reason: '算式结果与独立答案不一致' })
  })

  it('算式本身写不出可算的数：不通过', () => {
    const solved = {
      answerable: true,
      results: [{ label: '鸡的只数', value: '23', formula: '鸡的只数', final: true }],
    }
    expect(verifySolvedMath(solved)).toMatchObject({ ok: false, reason: '最终算式或数值无法安全复算' })
  })
})
