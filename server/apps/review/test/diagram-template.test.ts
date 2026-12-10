/** 模板题干和答案必须来自相同的数据，模型算错不放行。 */
import { describe, expect, it } from 'vitest'
import { verifyDiagramQuestion } from '../src/reviews/diagram-template'

const chart = {
  type: 'BAR_CHART', title: '植树统计图', unit: '棵',
  entries: [{ label: '甲组', value: 12 }, { label: '乙组', value: 7 }],
  operation: 'SUM', selected: [0, 1],
}

describe('A 档模板核对', () => {
  it('程序根据图表数据生成题干并核对答案', () => {
    expect(verifyDiagramQuestion(chart, '19棵')).toMatchObject({
      question: '根据植树统计图，甲组和乙组一共是多少棵？', standardAnswer: '19',
    })
    expect(verifyDiagramQuestion({ ...chart, type: 'TABLE', operation: 'DIFFERENCE' }, '5')).toMatchObject({ standardAnswer: '5' })
    expect(verifyDiagramQuestion({ ...chart, operation: 'READ', selected: [1] }, '7')).toMatchObject({ standardAnswer: '7' })
    expect(verifyDiagramQuestion({ ...chart, operation: 'MAX' }, '12')).toMatchObject({ standardAnswer: '12' })
    expect(verifyDiagramQuestion({ ...chart, operation: 'AVERAGE' }, '9.5')).toBeNull()
    expect(verifyDiagramQuestion({ ...chart, operation: 'AVERAGE', entries: [{ label: '甲', value: 12 }, { label: '乙', value: 8 }] }, '10')).toMatchObject({ standardAnswer: '10' })
  })

  it('路线与线段仅允许连续的合法区段，程序计算总长度', () => {
    const path = { type: 'ROUTE', points: ['家', '公园', '学校'], segments: [3, 5], from: 0, to: 2, unit: '千米' }
    expect(verifyDiagramQuestion(path, '8千米')).toMatchObject({ standardAnswer: '8', question: '沿图中路线从家到学校一共是多少千米？' })
    expect(verifyDiagramQuestion({ ...path, type: 'LINE_SEGMENT' }, '8')).not.toBeNull()
    expect(verifyDiagramQuestion(path, '7')).toBeNull()
    expect(verifyDiagramQuestion({ ...path, from: 2, to: 0 }, '8')).toBeNull()
    expect(verifyDiagramQuestion({ ...path, segments: [1, 1000] }, '1001')).toBeNull()
    expect(verifyDiagramQuestion({ ...path, points: ['家', '家', '学校'] }, '8')).toBeNull()
  })

  it('统计图按数据核对，扇形图占比必须合计百分之百', () => {
    const line = { ...chart, type: 'LINE_CHART' }
    expect(verifyDiagramQuestion(line, '19')).not.toBeNull()
    expect(verifyDiagramQuestion({ ...line, entries: [{ label: '过长的横轴标签', value: 12 }, chart.entries[1]] }, '19')).toBeNull()
    const pie = { ...chart, type: 'PIE_CHART', unit: '%', entries: [{ label: '甲', value: 60 }, { label: '乙', value: 40 }] }
    expect(verifyDiagramQuestion(pie, '100%')).not.toBeNull()
    expect(verifyDiagramQuestion({ ...pie, entries: [{ label: '甲', value: 70 }, { label: '乙', value: 40 }] }, '110')).toBeNull()
    expect(verifyDiagramQuestion({ ...pie, entries: [{ label: '甲', value: 100 }, { label: '乙', value: 0 }] }, '100')).toBeNull()
  })

  it('矩形和直角三角形按边长独立验算', () => {
    const rectangle = { type: 'RECTANGLE', width: 6, height: 4, operation: 'AREA', unit: 'cm' }
    expect(verifyDiagramQuestion(rectangle, '24平方厘米')).toMatchObject({ standardAnswer: '24' })
    expect(verifyDiagramQuestion({ ...rectangle, operation: 'PERIMETER' }, '20cm')).toMatchObject({ standardAnswer: '20' })
    expect(verifyDiagramQuestion({ ...rectangle, type: 'RIGHT_TRIANGLE' }, '12')).toMatchObject({ standardAnswer: '12' })
    expect(verifyDiagramQuestion({ ...rectangle, type: 'RIGHT_TRIANGLE', operation: 'PERIMETER' }, '20')).toBeNull()
    expect(verifyDiagramQuestion({ ...rectangle, width: 50, height: 1 }, '50')).toBeNull()
  })

  it('圆柱展开图明确长作为周长，并按半径与高验算体积', () => {
    const diagram = { type: 'CYLINDER_NET', radius: 3, height: 4, unit: 'cm' }
    expect(verifyDiagramQuestion(diagram, '36π')).toMatchObject({
      question: expect.stringContaining('长为6π厘米'), standardAnswer: '36π',
    })
    expect(verifyDiagramQuestion(diagram, '35π')).toBeNull()
    expect(verifyDiagramQuestion({ ...diagram, radius: -1 }, '36π')).toBeNull()
  })

  it('错误答案、越界引用、重复标签和自由格式均被拒绝', () => {
    expect(verifyDiagramQuestion(chart, '20棵')).toBeNull()
    expect(verifyDiagramQuestion({ ...chart, selected: [0, 8] }, '19')).toBeNull()
    expect(verifyDiagramQuestion({ ...chart, entries: [chart.entries[0], chart.entries[0]] }, '24')).toBeNull()
    expect(verifyDiagramQuestion({ ...chart, title: '<svg>' }, '19')).toBeNull()
    expect(verifyDiagramQuestion({ ...chart, type: 'SVG' }, '19')).toBeNull()
  })
})
