/**
 * 通用演示算核单测（整数格剪拼 + 等角分片贴边）：钉住「谁来算、什么算对」。
 *
 * 这些函数是通用道的正确性红线：模型只提方案，盖没盖住、接没接上全由这里判。
 * 用例里的期望值都是手算的，不从被测函数反推。
 */
import { describe, expect, it } from 'vitest'
import {
  cutCountOf,
  footprintOf,
  placeAgainst,
  progressOf,
  runGridActions,
  type GridAction,
} from '../src/animation/general/grid-kernel'
import { inspectStrip, joinPieces } from '../src/animation/general/wedge-kernel'

describe('整数格剪拼算核', () => {
  it('剪开后两块左右相邻，叠上去刚好盖住目标', () => {
    const actions: GridAction[] = [
      { op: 'split', id: 'p', axis: 'x', at: 5 },
      { op: 'place', id: 'p1', turn: 0, x: 0, y: 2 },
    ]
    const state = runGridActions({ width: 10, height: 2 }, { width: 5, height: 4 }, actions)
    expect(state.exact).toBe(true)
    expect(state.pieces.map((piece) => [piece.id, piece.x, piece.y, ...footprintOf(piece)])).toEqual([
      ['p0', 0, 0, 5, 2],
      ['p1', 0, 2, 5, 2],
    ])
  })

  it('转不转说的是最终方向：同一块再摆一次同样的位置是空操作，不会转回去', () => {
    const first: GridAction[] = [
      { op: 'split', id: 'p', axis: 'x', at: 4 },
      { op: 'place', id: 'p0', turn: 1, x: 0, y: 0 },
    ]
    const once = runGridActions({ width: 8, height: 3 }, { width: 6, height: 4 }, first)
    const twice = runGridActions({ width: 8, height: 3 }, { width: 6, height: 4 }, [...first, { op: 'place', id: 'p0', turn: 1, x: 0, y: 0 }])
    expect(twice.pieces).toEqual(once.pieces)
    expect(once.pieces[0].turned).toBe(true)
    expect(footprintOf(once.pieces[0])).toEqual([3, 4])
  })

  it('没盖住、有重叠、越界都如实数出来', () => {
    const actions: GridAction[] = [
      { op: 'split', id: 'p', axis: 'x', at: 5 },
      { op: 'place', id: 'p1', turn: 0, x: 0, y: 0 },
    ]
    const state = runGridActions({ width: 10, height: 2 }, { width: 5, height: 4 }, actions)
    expect(state.exact).toBe(false)
    expect(state).toMatchObject({ holes: 10, overlap: 10, outside: 0 })
  })

  it('剪多了、剪在碎片外、碎片不存在都拒绝', () => {
    expect(() => runGridActions({ width: 4, height: 1 }, { width: 2, height: 2 }, [{ op: 'split', id: 'p', axis: 'x', at: 4 }])).toThrow(/内部/)
    expect(() => runGridActions({ width: 4, height: 1 }, { width: 2, height: 2 }, [{ op: 'place', id: 'p9', turn: 0, x: 0, y: 0 }])).toThrow(/不存在/)
    expect(() => runGridActions({ width: 4, height: 1 }, { width: 2, height: 2 }, [{ op: 'place', id: 'p', turn: 2 as 0 | 1, x: 0, y: 0 }])).toThrow()
  })

  it('「贴着另一块摆」换算成坐标；进度量把叠在一起和放到外面都算退步', () => {
    const pieces = runGridActions({ width: 10, height: 2 }, { width: 5, height: 4 }, [{ op: 'split', id: 'p', axis: 'x', at: 5 }]).pieces
    expect(placeAgainst({ id: 'p1', turn: 0, against: 'p0', side: 'above' }, pieces)).toEqual({ x: 0, y: 2 })
    expect(placeAgainst({ id: 'p1', turn: 1, against: 'p0', side: 'right' }, pieces)).toEqual({ x: 5, y: 0 })
    expect(placeAgainst({ id: 'p1', turn: 0, against: 'p0', side: 'left', align: 'end' }, pieces)).toEqual({ x: -5, y: 0 })
    expect(() => placeAgainst({ id: 'p1', turn: 0, against: 'zz', side: 'above' }, pieces)).toThrow(/不存在/)

    const spread = runGridActions({ width: 10, height: 2 }, { width: 5, height: 4 }, [
      { op: 'split', id: 'p', axis: 'x', at: 5 },
      { op: 'place', id: 'p1', turn: 0, x: 0, y: 0 },
    ])
    const stacked = runGridActions({ width: 10, height: 2 }, { width: 5, height: 4 }, [
      { op: 'split', id: 'p', axis: 'x', at: 5 },
      { op: 'place', id: 'p1', turn: 0, x: 0, y: 2 },
    ])
    // 两块叠在一起：盖住 10 格但重叠 10 格，进度是 0；叠好是 20。
    expect(progressOf(spread)).toBe(0)
    expect(progressOf(stacked)).toBe(20)
    expect(cutCountOf([{ op: 'split', id: 'p', axis: 'x', at: 5 }, { op: 'place', id: 'p1', turn: 0, x: 0, y: 2 }])).toBe(1)
  })
})

describe('等角分片贴边算核', () => {
  const halfChord = (count: number) => Math.sin(Math.PI / count)
  const rise = (count: number) => Math.cos(Math.PI / count)

  it('径向边 0 和 2 互贴、外边保持水平，能排成两排，接缝两两重合', () => {
    const count = 8
    const { poses } = joinPieces(
      [
        [0, 0],
        [halfChord(count), rise(count)],
        [-halfChord(count), rise(count)],
      ],
      count,
      [0, 2],
      [1],
      1,
    )
    expect(poses).toHaveLength(count)
    const observation = inspectStrip(count, 1, poses)
    expect(observation).toMatchObject({ ok: true, paired: count - 1 })
    expect(observation).toMatchObject({ base: closeTo(count * halfChord(count)), height: closeTo(rise(count)) })
  })

  it('贴边与外边同号、或只拿一条径向边去贴，都排不成', () => {
    const triangle = [
      [0, 0],
      [halfChord(8), rise(8)],
      [-halfChord(8), rise(8)],
    ]
    expect(() => joinPieces(triangle, 8, [0, 1], [1], 1)).toThrow(/同号/)
    expect(() => joinPieces(triangle, 8, [0], [1], 1)).toThrow(/第 3 块/)
  })

  it('块叠在一起或同排有缺口时核验不通过', () => {
    const count = 8
    const poses = Array.from({ length: count }, (_, index) => [index * halfChord(count), (index % 2) * rise(count), index % 2 ? 180 : 0] as [number, number, number])
    expect(inspectStrip(count, 1, poses).ok).toBe(true)
    const stacked = poses.map((pose, index) => poses[index % 2])
    expect(inspectStrip(count, 1, stacked).ok).toBe(false)
    expect(inspectStrip(count, 1, [...poses.slice(0, 3), ...poses.slice(5)]).ok).toBe(false)
    expect(inspectStrip(7, 1, poses).ok).toBe(false)
  })
})

function closeTo(expected: number): number {
  return expect.closeTo(expected, 9)
}
