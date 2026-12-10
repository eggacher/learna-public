/**
 * 通用演示场景脚本单测：生成的脚本必须过现有验证器（形状 + 模拟器逐幕断言），
 * 最后一幕的位置要和算核的结果一致，幕数与讲解词长度合规，回到第 0 幕能恢复原样。
 */
import { describe, expect, it } from 'vitest'
import type { SceneScript } from '@learna/contracts'
import { renderSceneHtml } from '../src/animation/engine-shell'
import { simulateScene, snapshotPoint, snapshotVar } from '../src/animation/scene-simulator'
import { verifyScript } from '../src/animation/pipeline/verify'
import { GENERAL_PIECES_MODEL, buildPiecesScript } from '../src/animation/general/pieces-scene'
import { GENERAL_WEDGES_MODEL, buildWedgesScript } from '../src/animation/general/wedges-scene'
import { footprintOf, runGridActions } from '../src/animation/general/grid-kernel'

const FINGERPRINT = 'f'.repeat(64)

function piecesScript() {
  const source = { width: 10, height: 2 }
  const target = { width: 5, height: 4 }
  const actions = [
    { op: 'split' as const, id: 'p', axis: 'x' as const, at: 5 },
    { op: 'place' as const, id: 'p1', turn: 0 as const, x: 0, y: 2 },
  ]
  const request = { kind: 'pieces' as const, question: '一张横10厘米竖2厘米的纸，剪一刀后能拼成横5竖4的长方形吗？', source, target, cuts: 1, exactCuts: true, pieces: null, equalPieces: false }
  const script = buildPiecesScript({ ok: true, actions, resets: 0 }, request, FINGERPRINT)
  return { script, source, target, actions }
}

describe('矩形剪拼的场景脚本', () => {
  it('过验证器；四幕；最后一幕每块的中心和算核结果一致', () => {
    const { script, source, target, actions } = piecesScript()
    expect(script.meta.model).toBe(GENERAL_PIECES_MODEL)
    expect(verifyScript(script)).toEqual([])
    expect(script.stages.map((stage) => stage.id)).toEqual(['s0-paper', 's1-cut', 's2-assemble', 's3-conclusion'])
    expect(script.stages.every((stage) => stage.narration.length <= 80)).toBe(true)
    expect(script.stages[2].asserts).toHaveLength(1)

    const simulated = simulateScene(script)
    expect(simulated.ok).toBe(true)
    const final = runGridActions(source, target, actions)
    const scale = script.params.w_p0 / 5
    for (const piece of final.pieces) {
      const [width, height] = footprintOf(piece)
      const center = snapshotPoint(simulated.snapshot, piece.id)
      expect(center.ok).toBe(true)
      if (!center.ok) {
        return
      }
      const extentHeight = Math.max(source.height, target.height)
      expect(center.value.x).toBeCloseTo(16 + (piece.x + width / 2) * scale, 1)
      expect(center.value.y).toBeCloseTo(16 + (extentHeight - (piece.y + height / 2)) * scale, 1)
      expect(snapshotVar(simulated.snapshot, `turned_${piece.id}`)).toBe(piece.turned ? 1 : 0)
    }
  })

  it('回到第 0 幕恢复成一张完整的纸：碎块都藏起来、方向归零', () => {
    const { script } = piecesScript()
    // 全部播完后藏起来的是整张原纸，碎块都露着。
    const afterAll = simulateScene(script).snapshot
    expect([...afterAll.hidden]).toEqual(['p'])
    const backToStart: SceneScript = { ...script, stages: [script.stages[0]] }
    const restarted = simulateScene(backToStart).snapshot
    expect(restarted.hidden.has('p')).toBe(false)
    expect(restarted.hidden.has('p0')).toBe(true)
    expect(restarted.hidden.has('p1')).toBe(true)
    expect(snapshotVar(restarted, 'turned_p1')).toBe(0)
  })

  it('讲解词里的数来自核验过的结果；网页里挂的是剪拼插件', () => {
    const { script } = piecesScript()
    expect(script.stages[1].narration).toContain('剪 1 刀，得到 2 块，每块横 5 厘米、竖 2 厘米')
    expect(script.stages[3].narration).toContain('都是 20 平方厘米')
    const html = renderSceneHtml(script)
    expect(html).toContain('剪拼 · 动画讲解')
    expect(html).toContain('/* plugin: general-pieces */')
  })
})

describe('分块重排的场景脚本', () => {
  const poses = (count: number) => Array.from({ length: count }, (_, index) => [index * Math.sin(Math.PI / count), (index % 2) * Math.cos(Math.PI / count), index % 2 ? 180 : 0] as [number, number, number])
  const solved = {
    ok: true as const,
    shape: 'arc' as const,
    radius: null,
    stages: [
      { count: 8, poses: poses(8), seams: 7, base: 8 * Math.sin(Math.PI / 8), height: Math.cos(Math.PI / 8), baseOverRadius: 8 * Math.sin(Math.PI / 8), heightOverRadius: Math.cos(Math.PI / 8) },
      { count: 16, poses: poses(16), seams: 15, base: 16 * Math.sin(Math.PI / 16), height: Math.cos(Math.PI / 16), baseOverRadius: 16 * Math.sin(Math.PI / 16), heightOverRadius: Math.cos(Math.PI / 16) },
    ],
  }

  it('圆：每级份数两幕，再加结论，共五幕；过验证器', () => {
    const script = buildWedgesScript(solved, '给我用动画讲解下，圆面积的推理过程', FINGERPRINT)
    expect(script.meta.model).toBe(GENERAL_WEDGES_MODEL)
    expect(script.stages.map((stage) => stage.id)).toEqual(['s0-whole', 's1-strip', 's2-whole', 's3-strip', 's-last-conclusion'])
    expect(script.figures).toHaveLength(24)
    expect(script.stages.every((stage) => stage.narration.length <= 80)).toBe(true)
    expect(verifyScript(script)).toEqual([])
    expect(script.stages[4].narration).toContain('πr²')
    expect(script.stages[4].narration).not.toContain('半径 4')
  })

  it('排开后每块的尖端落在算核给的位置上；条带居中', () => {
    const script = buildWedgesScript(solved, 'q', FINGERPRINT)
    const snapshot = simulateScene({ ...script, stages: script.stages.slice(0, 2) }).snapshot
    const scale = script.params.radiusPx
    const xs = Array.from({ length: 8 }, (_, index) => snapshotPoint(snapshot, `a${index}`))
    expect(xs.every((point) => point.ok)).toBe(true)
    const first = snapshotPoint(snapshot, 'a0')
    const last = snapshotPoint(snapshot, 'a7')
    if (!first.ok || !last.ok) {
      return
    }
    // 第一块尖端在条带最左端（条带以画布中线 168 居中，半条长是 4·sin(π/8)·r），其后每块尖端右移 sin(π/8)·r。
    expect(first.value.x).toBeCloseTo(168 - 4 * Math.sin(Math.PI / 8) * scale, 1)
    expect(last.value.x - first.value.x).toBeCloseTo(7 * Math.sin(Math.PI / 8) * scale, 1)
    // 第二块翻了个身（180 度）；从原图的 -45 度转过去，取最近的那一个。
    expect(Math.abs(snapshotVar(snapshot, 'deg_a1') ?? 0)).toBeCloseTo(180, 0)
  })

  it('正多边形只有一级份数：三幕；给了半径时结论里代入', () => {
    const chord = { ...solved, shape: 'chord' as const, radius: 4, stages: [{ ...solved.stages[0], count: 8, poses: poses(8) }] }
    const script = buildWedgesScript(chord, 'q', FINGERPRINT)
    expect(script.stages).toHaveLength(3)
    expect(script.meta.title).toBe('正8边形 · 动画讲解')
    expect(verifyScript(script)).toEqual([])
    const circle = buildWedgesScript({ ...solved, radius: 4 }, 'q', FINGERPRINT)
    expect(circle.stages[4].narration).toContain('半径 4 厘米，面积是 16π 平方厘米')
    expect(renderSceneHtml(circle)).toContain('圆面积 · 动画讲解')
  })
})
