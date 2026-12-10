/**
 * 通用道的受控替身（缺省）：不联网、确定性，让「通用道 → 产物仓 → 出卡」这条链在门禁栈里可测。
 *
 * 它只会做几类形状固定的题（剪开后叠放、等分后并排或叠放、圆、正多边形），靠正则读题、用算核出动作，
 * 读不出来的题如实返回做不成。它不装成真实模型的水平，但出脚本、过验证器走的是和正式实现同一段代码。
 */
import type { SceneScript } from '@learna/contracts'
import { sceneFingerprint } from '../template-registry'
import { runGridActions, type GridAction } from './grid-kernel'
import { type GeneralKind, type GeneralLanePort } from './general-lane'
import { mentionedMeasure, mentionedPolygonEdges, mentionedSizes } from './request-text'
import { GENERAL_PIECES_MODEL, buildPiecesScript } from './pieces-scene'
import { GENERAL_WEDGES_MODEL, buildWedgesScript } from './wedges-scene'
import { inspectStrip, joinPieces, sectorSkeleton, type WedgePose } from './wedge-kernel'

type Attempt = { script: SceneScript } | { reason: string }

export function createFakeGeneralLane(kinds: readonly GeneralKind[]): GeneralLanePort {
  return {
    async generate(problemText) {
      const attempt = solveByShape(problemText, kinds)
      // 替身只认形状固定的题，读不出来就是「这道题现在做不了」；它不等模型，所以不报进度。
      return 'reason' in attempt
        ? { script: null, calls: 0, reason: attempt.reason, failReason: 'NOT_SUPPORTED' }
        : { script: attempt.script, calls: 0, reason: null, failReason: null }
    },
  }
}

function solveByShape(problemText: string, kinds: readonly GeneralKind[]): Attempt {
  const sizes = mentionedSizes(problemText)
  if (kinds.includes('pieces') && sizes.length >= 2) {
    const pieces = solvePaper(problemText, sizes[0], sizes[sizes.length - 1])
    if (pieces) {
      return { script: pieces }
    }
  }
  if (kinds.includes('wedges')) {
    const wedges = solveCenteredFigure(problemText)
    if (wedges) {
      return { script: wedges }
    }
  }
  return { reason: '替身只会做形状固定的题：矩形纸剪开后叠放或等分后并排、圆、正多边形；这道题它读不出来' }
}

/** 原纸竖着等分成 n 条：都转直角后并排，或不转上下叠放。只认这两种摆法。 */
function solvePaper(question: string, source: [number, number], target: [number, number]): SceneScript | null {
  for (let count = 2; count <= 6; count++) {
    if (source[0] % count !== 0) {
      continue
    }
    const strip = source[0] / count
    const rotated = target[0] === count * source[1] && target[1] === strip
    const stacked = target[0] === strip && target[1] === count * source[1]
    if (!rotated && !stacked) {
      continue
    }
    // 每一刀都剪在右边剩下的那一块上：剪开后右块的编号是原编号加 "1"。
    const actions: GridAction[] = []
    let remainder = 'p'
    for (let cut = 1; cut < count; cut++) {
      actions.push({ op: 'split', id: remainder, axis: 'x', at: strip })
      remainder = `${remainder}1`
    }
    const pieces = runGridActions({ width: source[0], height: source[1] }, { width: target[0], height: target[1] }, actions).pieces
    for (const [index, piece] of pieces.entries()) {
      actions.push({ op: 'place', id: piece.id, turn: rotated ? 1 : 0, x: rotated ? index * source[1] : 0, y: rotated ? 0 : index * source[1] })
    }
    return buildPiecesScript(
      { ok: true, actions, resets: 0 },
      { kind: 'pieces', question, source: { width: source[0], height: source[1] }, target: { width: target[0], height: target[1] }, cuts: count - 1, exactCuts: false, pieces: null, equalPieces: false },
      sceneFingerprint(GENERAL_PIECES_MODEL, question),
    )
  }
  return null
}

/** 圆：两级份数（8、16）；正多边形：按边数。半径取题目给的半径或直径的一半。 */
function solveCenteredFigure(question: string): SceneScript | null {
  const edges = mentionedPolygonEdges(question)
  const saidRadius = mentionedMeasure(question, '半径')
  const saidDiameter = mentionedMeasure(question, '直径')
  const radius = saidRadius !== null ? saidRadius : saidDiameter !== null ? saidDiameter / 2 : null
  const drawing = radius ?? 1
  const counts = edges !== null && edges % 2 === 0 ? [edges] : edges === null && question.includes('圆') ? [8, 16] : []
  if (counts.length === 0) {
    return null
  }
  const stages = counts.map((count) => {
    const { poses } = joinPieces(sectorSkeleton(count, drawing), count, [0, 2], [1], 1)
    return { count, poses: poses as WedgePose[] }
  })
  for (const stage of stages) {
    if (!inspectStrip(stage.count, drawing, stage.poses).ok) {
      return null
    }
  }
  return buildWedgesScript(
    {
      ok: true,
      shape: edges !== null ? 'chord' : 'arc',
      radius,
      stages: stages.map((stage) => {
        const strip = inspectStrip(stage.count, drawing, stage.poses)
        return {
          ...stage,
          seams: strip.paired ?? 0,
          base: strip.base ?? 0,
          height: strip.height ?? 0,
          baseOverRadius: (strip.base ?? 0) / drawing,
          heightOverRadius: (strip.height ?? 0) / drawing,
        }
      }),
    },
    question,
    sceneFingerprint(GENERAL_WEDGES_MODEL, question),
  )
}
