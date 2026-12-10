/** 有理数复算兜底：只覆盖可确定求值的客观题，其余不表态。 */
import { describe, expect, it } from 'vitest'
import { evaluateExpression, extractExpression, parseRational, recalcVerdict } from '../src/pipeline/math-recalc'

describe('解析有理数', () => {
  it('整数、小数、分数、带分数都能解析', () => {
    expect(parseRational('12')).toEqual({ n: 12n, d: 1n })
    expect(parseRational('-2.5')).toEqual({ n: -5n, d: 2n })
    expect(parseRational('3/4')).toEqual({ n: 3n, d: 4n })
    expect(parseRational('2 1/3')).toEqual({ n: 7n, d: 3n })
  })

  it('约分到最简，便于精确比较', () => {
    expect(parseRational('4/8')).toEqual({ n: 1n, d: 2n })
    expect(parseRational('0.50')).toEqual({ n: 1n, d: 2n })
  })

  it('认不出的写法返回 null，不猜', () => {
    expect(parseRational('')).toBe(null)
    expect(parseRational('x')).toBe(null)
    expect(parseRational('1/0')).toBe(null)
  })
})

describe('算式求值', () => {
  it('按先乘除后加减与括号求值', () => {
    expect(evaluateExpression('1+2*3')).toEqual({ n: 7n, d: 1n })
    expect(evaluateExpression('(1+2)*3')).toEqual({ n: 9n, d: 1n })
    expect(evaluateExpression('1/2+1/3')).toEqual({ n: 5n, d: 6n })
  })

  it('支持小数、负号与中文运算符', () => {
    expect(evaluateExpression('0.1+0.2')).toEqual({ n: 3n, d: 10n })
    expect(evaluateExpression('-3+1')).toEqual({ n: -2n, d: 1n })
    expect(evaluateExpression('6÷2×3')).toEqual({ n: 9n, d: 1n })
  })

  it('除零与语法错误返回 null', () => {
    expect(evaluateExpression('1/0')).toBe(null)
    expect(evaluateExpression('1+')).toBe(null)
    expect(evaluateExpression('(1+2')).toBe(null)
  })
})

describe('复算判定', () => {
  it('算式结果与作答一致判正确，不一致判错误', () => {
    expect(recalcVerdict('计算 3/4 + 1/4', '1')).toBe('CORRECT')
    expect(recalcVerdict('计算 3/4 + 1/4', '1/2')).toBe('WRONG')
  })

  it('填空题取等号左侧求值', () => {
    expect(recalcVerdict('12 × 8 = ▢', '96')).toBe('CORRECT')
    expect(recalcVerdict('12 × 8 = ▢', '86')).toBe('WRONG')
  })

  it('数字题号后的空格不能与算式拼成小数；不确定时不覆盖模型', () => {
    expect(recalcVerdict('15. 25+18=', '43')).toBe(null)
    expect(recalcVerdict('16. 26+19=', '45')).toBe(null)
    expect(recalcVerdict('0.1 + 0.2 = ▢', '0.3')).toBe('CORRECT')
  })

  it('小数作答按有理数精确比较，不吃浮点误差', () => {
    expect(recalcVerdict('0.1 + 0.2 = ▢', '0.3')).toBe('CORRECT')
    expect(recalcVerdict('0.1 + 0.2 = ▢', '0.30000001')).toBe('WRONG')
  })

  it('作答不是数、题目没有算式、纯数字题都不表态', () => {
    expect(recalcVerdict('计算 1+1', '答案是二')).toBe(null)
    expect(recalcVerdict('请说明你的思路', '2')).toBe(null)
    expect(recalcVerdict('第 12 题', '12')).toBe(null)
  })
})

describe('算式抽取', () => {
  it('从中文题干里抽出算式', () => {
    expect(extractExpression('小明有 5 个苹果，又买了 3 个，算式 5+3 等于多少')).toBe('5+3')
  })

  it('纯数字不当作算式', () => {
    expect(extractExpression('答案是 42')).toBe(null)
  })
})
