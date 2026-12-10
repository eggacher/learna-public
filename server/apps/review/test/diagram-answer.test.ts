/** 图形题的答案比较只容许该模板实际指定的单位。 */
import { describe, expect, it } from 'vitest'
import { answerMatchesDiagram } from '../src/reviews/judging.service'

describe('带图题答案单位', () => {
  it('支持图表和路线题的正确单位，不接受其他单位', () => {
    expect(answerMatchesDiagram('19棵', '19', { type: 'TABLE', unit: '棵' })).toBe(true)
    expect(answerMatchesDiagram('19米', '19', { type: 'TABLE', unit: '棵' })).toBe(false)
    expect(answerMatchesDiagram('8千米', '8', { type: 'ROUTE', unit: '千米' })).toBe(true)
  })

  it('面积、周长和体积使用各自的单位，兼容 π 与 pi', () => {
    expect(answerMatchesDiagram('24cm²', '24', { type: 'RECTANGLE', operation: 'AREA' })).toBe(true)
    expect(answerMatchesDiagram('24厘米', '24', { type: 'RECTANGLE', operation: 'AREA' })).toBe(false)
    expect(answerMatchesDiagram('20厘米', '20', { type: 'RECTANGLE', operation: 'PERIMETER' })).toBe(true)
    expect(answerMatchesDiagram('45pi cm³', '45π', { type: 'CYLINDER_NET' })).toBe(true)
    expect(answerMatchesDiagram('45πcm²', '45π', { type: 'CYLINDER_NET' })).toBe(false)
    expect(answerMatchesDiagram('19棵', '19', null)).toBe(false)
  })
})
