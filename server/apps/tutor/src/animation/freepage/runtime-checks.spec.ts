/**
 * 逐幕实跑的判定口径（combineChecks）：这里钉住「没画出来」的两种说法——
 * 只有文字/emoji 的一幕要说清楚是缺图形（不然模型不知道重写该改什么），
 * 真的一无所有才是「画面上是空白的」。
 */
import { describe, expect, it } from 'vitest'
import { combineChecks, type FreePageRuntime, type FreePageStageView } from './runtime-checks'
import type { FreePageAnswer } from './static-checks'

const answer: FreePageAnswer = {
  visualizable: true,
  title: '梯形面积',
  html: '<html></html>',
  facts: { results: [{ label: '梯形的面积', value: '84', unit: '平方厘米', final: true }] },
}

function stage(overrides: Partial<FreePageStageView> = {}): FreePageStageView {
  return {
    index: 0,
    caption: '梯形的面积是 84 平方厘米。',
    svg: true,
    svgHtml: '<polygon points="0,0 10,10 0,10"/>',
    texts: [],
    shapes: 1,
    paintedRatio: 0.3,
    ...overrides,
  }
}

function runtime(stages: FreePageStageView[]): FreePageRuntime {
  return {
    pageErrors: [],
    requests: [],
    pageFactsRaw: JSON.stringify(answer.facts),
    stageCount: stages.length,
    stages,
  }
}

describe('逐幕实跑判定', () => {
  it('画了图形、结论也讲了：通过', () => {
    const result = combineChecks(answer, runtime([stage(), stage({ index: 1 })]))
    expect(result).toEqual({ ok: true, errors: [], conclusionErrors: [] })
  })

  it('整幕只有文字和 emoji：说成缺图形，并给出怎么改，不笼统说空白', () => {
    const textOnly = stage({ index: 1, shapes: 0, paintedRatio: 0, svgHtml: '<text>🐔</text>', texts: ['🐔', '假设全是鸡'] })
    const result = combineChecks(answer, runtime([stage(), textOnly]))
    expect(result.ok).toBe(false)
    expect(result.errors).toContain(
      '第 2 幕：只有文字和 emoji，没有画出任何图形；文字和 emoji 只能做标注，不能代替图形。请用 rect、circle、path、line 这类 SVG 图形把这一幕讲到的对象画出来',
    )
    expect(result.errors.some((error) => error.includes('画面上是空白的'))).toBe(false)
  })

  it('真的一无所有（没有图形也没有文字）：才叫画面上是空白的', () => {
    const empty = stage({ index: 1, shapes: 0, paintedRatio: 0, svgHtml: '', texts: [] })
    const result = combineChecks(answer, runtime([stage(), empty]))
    expect(result.errors).toContain('第 2 幕：画面上是空白的，没有看到任何图形')
  })
})
