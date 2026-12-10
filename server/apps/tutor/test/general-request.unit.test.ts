/**
 * 通用演示读题单测：选对演示之外，重点是「读到的条件必须在题面里有来历」。
 * 生产上没有答案钥匙，这道护栏用来防止读错题却照画。
 */
import { describe, expect, it } from 'vitest'
import { chooseDemonstration, validateChoice } from '../src/animation/general/request'
import { numbersIn } from '../src/animation/general/request-text'
import type { GeneralAsk } from '../src/animation/general/prompts'

const PAPER = '一张横10厘米竖2厘米的纸，剪一刀后能拼成横5竖4的长方形吗？演示给我看。'

describe('通用演示读题：矩形剪拼', () => {
  it('尺寸、刀数都照题目读才算合规', () => {
    const checked = validateChoice(PAPER, { kind: 'pieces', params: { source: [10, 2], target: [5, 4], cuts: 1, pieces: null } })
    expect(checked).toEqual({
      ok: true,
      value: { kind: 'pieces', question: PAPER, source: { width: 10, height: 2 }, target: { width: 5, height: 4 }, cuts: 1, exactCuts: true, pieces: null, equalPieces: false },
    })
  })

  it('尺寸不在题目里、刀数块数和题目说的不一样，都退回去', () => {
    // 4 和 5 都在题目里出现过，但题目说的是「横 5 竖 4」：横竖读反了也要拦。
    expect(validateChoice(PAPER, { kind: 'pieces', params: { source: [10, 2], target: [4, 5], cuts: 1 } })).toMatchObject({ ok: false, reason: expect.stringContaining('横竖读反了') })
    expect(validateChoice(PAPER, { kind: 'pieces', params: { source: [10, 3], target: [5, 4], cuts: 1 } })).toMatchObject({ ok: false, reason: expect.stringContaining('3 不在题目里') })
    expect(validateChoice(PAPER, { kind: 'pieces', params: { source: [10, 2], target: [5, 4], cuts: 2 } })).toMatchObject({ ok: false, reason: expect.stringContaining('剪 1 刀') })
    const four = '一张横16厘米、竖宽2厘米的纸条，剪三刀分成四块一样大的，拼成横8竖4的长方形。'
    expect(validateChoice(four, { kind: 'pieces', params: { source: [16, 2], target: [8, 4], cuts: 3, pieces: 3 } })).toMatchObject({ ok: false, reason: expect.stringContaining('分成 4 块') })
    expect(validateChoice(four, { kind: 'pieces', params: { source: [16, 2], target: [8, 4], cuts: 3, pieces: 4 } })).toMatchObject({ ok: true, value: { exactCuts: true, pieces: 4, equalPieces: true } })
    const loose = '一张横10厘米竖2厘米的纸能拼成横5竖4的长方形吗？'
    expect(validateChoice(loose, { kind: 'pieces', params: { source: [10, 2], target: [5, 4], cuts: 3 } })).toMatchObject({ ok: true, value: { cuts: 3, exactCuts: false, equalPieces: false } })
  })

  it('不做要说明原因；不认识的演示方式退回去', () => {
    expect(validateChoice('三角形内角和', { kind: 'none', params: { reason: '这是概念题' } })).toEqual({ ok: true, value: { kind: 'none', reason: '这是概念题' } })
    expect(validateChoice('三角形内角和', { kind: 'none', params: {} })).toMatchObject({ ok: false })
    expect(validateChoice('x', { kind: 'quantity', params: {} })).toMatchObject({ ok: false, reason: expect.stringContaining('pieces、wedges、none') })
  })
})

describe('通用演示读题：分块重排', () => {
  it('圆：半径可以是题目给的半径或直径的一半', () => {
    const diameter = '圆的直径是8厘米，用动画演示一下它的面积是怎么来的。'
    expect(validateChoice(diameter, { kind: 'wedges', params: { kind: 'arc', counts: [8, 16], radius: 4 } })).toMatchObject({ ok: true, value: { shape: 'arc', counts: [8, 16], radius: 4 } })
    expect(validateChoice(diameter, { kind: 'wedges', params: { kind: 'arc', counts: [8, 16], radius: 8 } })).toMatchObject({ ok: false, reason: expect.stringContaining('找不到来历') })
    expect(validateChoice('为什么圆的面积等于 π 乘半径的平方？', { kind: 'wedges', params: { kind: 'arc', counts: [8], radius: null } })).toMatchObject({ ok: false, reason: expect.stringContaining('两级份数') })
    expect(validateChoice('为什么圆的面积等于 π 乘半径的平方？', { kind: 'wedges', params: { kind: 'arc', counts: [8, 16], radius: null } })).toMatchObject({ ok: true })
    const radius = '一个半径为4厘米的圆，用动画说明它的面积为什么是16π平方厘米。'
    expect(validateChoice(radius, { kind: 'wedges', params: { kind: 'arc', counts: [8, 16], radius: 2 } })).toMatchObject({ ok: false, reason: expect.stringContaining('找不到来历') })
    expect(validateChoice(radius, { kind: 'wedges', params: { kind: 'arc', counts: [8, 16], radius: 4 } })).toMatchObject({ ok: true })
  })

  it('正多边形：份数必须等于题目说的边数；题目没说正几边形就不能按多边形做', () => {
    const twelve = '周长是二十四厘米的正十二边形，能用分块动画解释半周长乘边心距吗？'
    expect(validateChoice(twelve, { kind: 'wedges', params: { kind: 'chord', counts: [10], radius: null } })).toMatchObject({ ok: false, reason: expect.stringContaining('正 12 边形') })
    expect(validateChoice(twelve, { kind: 'wedges', params: { kind: 'chord', counts: [12], radius: null } })).toMatchObject({ ok: true, value: { shape: 'chord', counts: [12] } })
    expect(validateChoice('把这个图形剪开重排', { kind: 'wedges', params: { kind: 'chord', counts: [12], radius: null } })).toMatchObject({ ok: false, reason: expect.stringContaining('没有说正几边形') })
  })
})

describe('通用演示读题：带着原因重选', () => {
  it('不合规就把原因交回去重选，直到合规', async () => {
    const inputs: Record<string, unknown>[] = []
    const ask: GeneralAsk = async (_tag, input) => {
      inputs.push(input)
      return inputs.length === 1
        ? { kind: 'pieces', params: { source: [10, 2], target: [4, 5], cuts: 1 } }
        : { kind: 'pieces', params: { source: [10, 2], target: [5, 4], cuts: 1 } }
    }
    const request = await chooseDemonstration(ask, PAPER)
    expect(request.kind).toBe('pieces')
    expect(inputs).toHaveLength(2)
    expect(JSON.stringify(inputs[1])).toContain('横竖读反了')
  })

  it('连续不合规就如实不做，并留下原因', async () => {
    let calls = 0
    const ask: GeneralAsk = async () => {
      calls += 1
      return { kind: 'wedges', params: { kind: 'circle' } }
    }
    const request = await chooseDemonstration(ask, '随便')
    expect(request).toEqual({ kind: 'none', reason: expect.stringContaining('读题几次都不合规') })
    expect(calls).toBe(3)
  })

  it('题面里的数能读出来', () => {
    expect([...numbersIn('横10.5厘米竖2厘米')]).toEqual([10.5, 2])
  })
})
