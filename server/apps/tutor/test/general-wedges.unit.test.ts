/**
 * 分块重排工具单测：模型只声明贴边方式，每块的位置由算核解算，接缝逐条核验。
 * 用按脚本作答的替身，不花真实调用。
 */
import { describe, expect, it } from 'vitest'
import { createScriptedAsk, type Script } from './general-test-support'
import { solveWedges } from '../src/animation/general/wedges-tool'

const CIRCLE = { question: '给我用动画讲解下，圆面积的推理过程', shape: 'arc' as const, counts: [8, 16], radius: null }
const OCTAGON = { question: '把正八边形分块拼起来解释它的面积，中心到顶点的距离是5厘米。', shape: 'chord' as const, counts: [8], radius: 5 }
const valid = { joins: [0, 2], level: [1], direction: 1 }

describe('分块重排工具', () => {
  it('贴边方式合适时一次通过，每一级份数的接缝都两两重合', async () => {
    const outcome = await solveWedges(createScriptedAsk([['wedges', valid]]), CIRCLE)
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) {
      return
    }
    expect(outcome.stages.map((stage) => [stage.count, stage.poses.length, stage.seams])).toEqual([
      [8, 8, 7],
      [16, 16, 15],
    ])
    // 底边长与两排间距换算成「半径的多少倍」，份数越多越接近 π 和 1。
    expect(outcome.stages[0].baseOverRadius).toBeCloseTo(8 * Math.sin(Math.PI / 8), 9)
    expect(outcome.stages[1].baseOverRadius).toBeGreaterThan(outcome.stages[0].baseOverRadius)
    expect(outcome.stages[1].heightOverRadius).toBeGreaterThan(outcome.stages[0].heightOverRadius)
  })

  it('贴边约束选错时把原因喂回去重选，重选后通过', async () => {
    const script: Script = [
      ['wedges', { joins: [0, 1, 2], level: [1], direction: 1 }],
      ['wedges', { joins: [0], level: [1], direction: 1 }],
      ['wedges', valid],
    ]
    const ask = createScriptedAsk(script)
    const outcome = await solveWedges(ask, OCTAGON)
    expect(outcome.ok).toBe(true)
    const inputs = ask.inputs()
    expect(inputs).toHaveLength(3)
    expect(JSON.stringify(inputs[1].input)).toContain('不能同号')
    expect(JSON.stringify(inputs[2].input)).toContain('第 3 块')
    expect(JSON.stringify(inputs[1].input)).toContain('三条边的长度')
  })

  it('连续几次都不成立就如实返回做不成，并留下原因', async () => {
    const ask = createScriptedAsk([
      ['wedges', { joins: [0], level: [1], direction: 1 }],
      ['wedges', { joins: [0], level: [1], direction: 1 }],
      ['wedges', { joins: [0], level: [1], direction: 1 }],
    ])
    expect(await solveWedges(ask, OCTAGON)).toMatchObject({ ok: false, reason: expect.stringContaining('第 3 块') })
    expect(ask.inputs()).toHaveLength(3)
  })

  it('份数不合法时不问模型', async () => {
    const ask = createScriptedAsk([])
    expect(await solveWedges(ask, { ...CIRCLE, counts: [7, 8] })).toMatchObject({ ok: false, reason: expect.stringContaining('份数') })
    expect(await solveWedges(ask, { ...CIRCLE, counts: [16, 8] })).toMatchObject({ ok: false })
    expect(ask.inputs()).toHaveLength(0)
  })

  it('给了半径就按那个半径算底边和高；没给按单位半径', async () => {
    const withRadius = await solveWedges(createScriptedAsk([['wedges', valid]]), OCTAGON)
    const unit = await solveWedges(createScriptedAsk([['wedges', valid]]), { ...OCTAGON, radius: null })
    expect(withRadius.ok && unit.ok).toBe(true)
    if (!withRadius.ok || !unit.ok) {
      return
    }
    expect(withRadius.stages[0].base).toBeCloseTo(5 * unit.stages[0].base, 9)
  })
})
