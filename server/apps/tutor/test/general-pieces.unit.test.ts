/**
 * 矩形剪拼工具单测：模型只提剪法和整体摆法，坐标、方向、是否拼成由算核决定。
 * 用按脚本作答的替身，不花真实调用；重点钉住研究里出过问题的几处：
 * 空操作、剪开不算停滞、转不转是最终方向、剪错能重来、题目要求的刀数块数要满足。
 */
import { describe, expect, it } from 'vitest'
import { footprintOf, runGridActions, type GridAction } from '../src/animation/general/grid-kernel'
import { createScriptedAsk, type Script } from './general-test-support'
import { solvePieces } from '../src/animation/general/pieces-tool'

const PAPER = { question: '一张横10厘米竖2厘米的纸，剪一刀后能拼成横5竖4的长方形吗？', source: { width: 10, height: 2 }, target: { width: 5, height: 4 }, cuts: 1, exactCuts: true, pieces: null, equalPieces: false }

const plan = (at: number, arrangement = '两块上下叠放'): unknown => ({ cuts: [{ id: 'p', axis: 'x', at }], arrangement })
const cut = (id: string, at: number): unknown => ({ op: 'split', id, axis: 'x', at })

describe('矩形剪拼工具', () => {
  it('剪开后用整体摆法一次提交，拼满目标才出结果；模型不用决定每块转不转', async () => {
    const script: Script = [
      ['pieces-plan', plan(5)],
      ['pieces-act', cut('p', 5)],
      ['pieces-act', { op: 'arrange', candidates: [{ layout: [['p0'], ['p1']] }] }],
    ]
    const outcome = await solvePieces(createScriptedAsk(script), PAPER)
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) {
      return
    }
    const final = runGridActions(PAPER.source, PAPER.target, outcome.actions)
    expect(final.exact).toBe(true)
    expect(final.pieces.every((piece) => piece.turned === false)).toBe(true)
  })

  it('空操作会被如实指出，连续没有进展就停下说明原因，不耗尽步数', async () => {
    const noop = { op: 'place', id: 'p0', turn: 0, x: 0, y: 0 }
    const script: Script = [
      ['pieces-plan', plan(5)],
      ['pieces-act', cut('p', 5)],
      ['pieces-act', noop],
      ['pieces-act', noop],
      ['pieces-act', noop],
    ]
    const ask = createScriptedAsk(script)
    const outcome = await solvePieces(ask, PAPER)
    expect(outcome).toMatchObject({ ok: false, reason: expect.stringContaining('没有进展') })
    expect(ask.inputs().filter((entry) => entry.tag === 'pieces-act')).toHaveLength(4)
    expect(JSON.stringify(ask.inputs()[3].input)).toContain('没有产生任何变化')
  })

  it('剪开之后如实说剪成了什么，不说「没有更接近目标」', async () => {
    const ask = createScriptedAsk([
      ['pieces-plan', plan(5)],
      ['pieces-act', cut('p', 5)],
      ['pieces-act', { op: 'stop', why: '不会摆' }],
    ])
    await solvePieces(ask, PAPER)
    expect(String((ask.inputs()[2].input as { 观察: { 上一步: string } }).观察.上一步)).toContain('剪开了：p 变成 p0 和 p1')
  })

  it('剪错了可以从头再来，重来后按新的剪法拼成', async () => {
    const script: Script = [
      ['pieces-plan', plan(3)],
      ['pieces-act', cut('p', 3)],
      ['pieces-act', cut('p1', 3)],
      ['pieces-act', { op: 'arrange', candidates: [{ layout: [['p0', 'p10', 'p11']] }] }],
      ['pieces-act', { op: 'reset' }],
      ['pieces-act', cut('p', 4)],
      ['pieces-act', cut('p1', 4)],
      ['pieces-act', { op: 'arrange', candidates: [{ layout: [['p0', 'p10', 'p11']] }] }],
    ]
    const ask = createScriptedAsk(script)
    const thin = { question: '横长12厘米、竖宽1厘米的纸条，剪两刀等分，三块都转直角后拼成横3竖4的矩形。', source: { width: 12, height: 1 }, target: { width: 3, height: 4 }, cuts: 2, exactCuts: true, pieces: null, equalPieces: false }
    const outcome = await solvePieces(ask, thin)
    expect(outcome).toMatchObject({ ok: true, resets: 1 })
    expect(String((ask.inputs()[5].input as { 观察: { 上一步: string } }).观察.上一步)).toContain('上一遍剪出的块是 p0 宽 3 × 高 1')
  })

  it('拼满了但没满足题目要求的刀数、块数时不算，并告诉模型差在哪', async () => {
    // 两刀剪出 8×2、4×2、4×2 三块，排成两行正好是 8×4；但题目要的是三刀四块一样大。
    const four = { question: '一张横16厘米、竖宽2厘米的纸条，剪三刀分成四块一样大的，拼成横8竖4的长方形。', source: { width: 16, height: 2 }, target: { width: 8, height: 4 }, cuts: 3, exactCuts: true, pieces: 4, equalPieces: true }
    const script: Script = [
      ['pieces-plan', plan(8, '剪成四块')],
      ['pieces-act', cut('p', 8)],
      ['pieces-act', cut('p1', 4)],
      ['pieces-act', { op: 'arrange', candidates: [{ layout: [['p0'], ['p10', 'p11']] }] }],
      ['pieces-act', { op: 'stop', why: '做不到' }],
    ]
    const ask = createScriptedAsk(script)
    const outcome = await solvePieces(ask, four)
    expect(outcome).toMatchObject({ ok: false })
    const feedback = String((ask.inputs()[4].input as { 观察: { 上一步: string } }).观察.上一步)
    expect(feedback).toContain('拼是拼满了')
    expect(feedback).toContain('题目要求剪 3 刀，现在是 2 刀')
    expect(feedback).toContain('分成 4 块，现在是 3 块')
  })

  it('各块不一样大而题目要求一样大时也不算', async () => {
    // 剪成 6×2、3×2、3×2 三块，排成两行正好是 6×4，刀数也对；但题目要求三块一样大。
    const equal = { question: '横12厘米竖2厘米的纸，剪两刀分成三块一样大的，拼成横6竖4的长方形。', source: { width: 12, height: 2 }, target: { width: 6, height: 4 }, cuts: 2, exactCuts: true, pieces: null, equalPieces: true }
    const script: Script = [
      ['pieces-plan', plan(6)],
      ['pieces-act', cut('p', 6)],
      ['pieces-act', cut('p1', 3)],
      ['pieces-act', { op: 'arrange', candidates: [{ layout: [['p0'], ['p10', 'p11']] }] }],
      ['pieces-act', { op: 'stop', why: '不会' }],
    ]
    const ask = createScriptedAsk(script)
    expect(await solvePieces(ask, equal)).toMatchObject({ ok: false })
    expect(String((ask.inputs()[4].input as { 观察: { 上一步: string } }).观察.上一步)).toContain('题目要求各块一样大')
  })

  it('重来后第一刀还和上一遍一样：不执行，告诉它换位置并给出几个候选', async () => {
    const script: Script = [
      ['pieces-plan', plan(3)],
      ['pieces-act', cut('p', 3)],
      ['pieces-act', cut('p1', 3)],
      ['pieces-act', { op: 'arrange', candidates: [{ layout: [['p0', 'p10', 'p11']] }] }],
      ['pieces-act', { op: 'reset' }],
      // 和上一遍一样在 3 处剪：不执行。
      ['pieces-act', cut('p', 3)],
      ['pieces-act', cut('p', 4)],
      ['pieces-act', cut('p1', 4)],
      ['pieces-act', { op: 'arrange', candidates: [{ layout: [['p0', 'p10', 'p11']] }] }],
    ]
    const ask = createScriptedAsk(script)
    const thin = { question: '横长12厘米、竖宽1厘米的纸条，剪两刀等分，三块都转直角后拼成横3竖4的矩形。', source: { width: 12, height: 1 }, target: { width: 3, height: 4 }, cuts: 2, exactCuts: true, pieces: null, equalPieces: false }
    const outcome = await solvePieces(ask, thin)
    expect(outcome).toMatchObject({ ok: true, resets: 1 })
    const afterRepeat = String((ask.inputs()[6].input as { 观察: { 上一步: string } }).观察.上一步)
    expect(afterRepeat).toContain('又在 p 上 x=3 剪，和上一遍一样')
    expect(afterRepeat).toContain('x=4')
    // 被拒的那一刀没有记入动作：第一刀是 4。
    if (outcome.ok) {
      expect(outcome.actions[0]).toMatchObject({ op: 'split', at: 4 })
    }
  })

  it('少剪了刀：提示还能剪几刀、先在哪块上剪', async () => {
    const four = { question: '一张横16厘米、竖宽2厘米的纸条，剪三刀分成四块一样大的，拼成横8竖4的长方形。', source: { width: 16, height: 2 }, target: { width: 8, height: 4 }, cuts: 3, exactCuts: true, pieces: 4, equalPieces: true }
    const script: Script = [
      ['pieces-plan', plan(8, '剪成四块')],
      ['pieces-act', cut('p', 8)],
      ['pieces-act', cut('p1', 4)],
      ['pieces-act', { op: 'arrange', candidates: [{ layout: [['p0'], ['p10', 'p11']] }] }],
      ['pieces-act', { op: 'stop', why: '做不到' }],
    ]
    const ask = createScriptedAsk(script)
    await solvePieces(ask, four)
    const feedback = String((ask.inputs()[4].input as { 观察: { 上一步: string } }).观察.上一步)
    // 剩下的大块是 8×2 的 p0：再在它中间剪一刀就是四块 4×2。
    expect(feedback).toContain('还可以再剪 1 刀')
    expect(feedback).toContain('在最大的那块 p0 上剪')
    expect(feedback).toContain('x=4')
  })

  it('面积不等、不许剪、原纸本来就是目标，都不问模型直接如实返回', async () => {
    const ask = createScriptedAsk([])
    expect(await solvePieces(ask, { ...PAPER, source: { width: 7, height: 2 }, target: { width: 4, height: 4 } })).toMatchObject({ ok: false, reason: expect.stringContaining('面积不等') })
    expect(await solvePieces(ask, { ...PAPER, cuts: 0, exactCuts: false })).toMatchObject({ ok: false, reason: expect.stringContaining('不许剪') })
    expect(await solvePieces(ask, { ...PAPER, source: { width: 5, height: 4 } })).toMatchObject({ ok: false, reason: expect.stringContaining('本来就是') })
    expect(ask.inputs()).toHaveLength(0)
  })

  it('模型把答案多包一层时照常认', async () => {
    const script: Script = [
      ['pieces-plan', { reasoning: '从中间剪', action: plan(5) }],
      ['pieces-act', { type: 'json_object', content: cut('p', 5) }],
      ['pieces-act', { response: { op: 'arrange', candidates: [{ layout: [['p0'], ['p1']] }] } }],
    ]
    expect(await solvePieces(createScriptedAsk(script), PAPER)).toMatchObject({ ok: true })
  })
})

describe('整体摆法的方向与坐标', () => {
  it('每块转不转的各种组合都会试，取能排满的；拼好后每块的方向记在动作里', async () => {
    const script: Script = [
      ['pieces-plan', plan(4, '都转直角并排')],
      ['pieces-act', cut('p', 4)],
      ['pieces-act', { op: 'arrange', candidates: [{ layout: [['p0', 'p1']] }] }],
    ]
    const outcome = await solvePieces(createScriptedAsk(script), { ...PAPER, source: { width: 8, height: 3 }, target: { width: 6, height: 4 } })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) {
      return
    }
    const placements = outcome.actions.filter((action) => action.op === 'place') as Extract<GridAction, { op: 'place' }>[]
    expect(placements.map((action) => [action.id, action.turn, action.x, action.y])).toEqual([
      ['p0', 1, 0, 0],
      ['p1', 1, 3, 0],
    ])
    const final = runGridActions({ width: 8, height: 3 }, { width: 6, height: 4 }, outcome.actions)
    expect(final.pieces.map((piece) => footprintOf(piece))).toEqual([
      [3, 4],
      [3, 4],
    ])
  })
})
