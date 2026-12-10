/**
 * 矩形剪拼的场景脚本（S18 通用道）：把算核核验过的剪拼结果翻译成 SceneScript。
 *
 * 脚本里的对象是「数学镜像」：每块纸是一个点（它的中心），宽高和方向记在参数与状态里，
 * 画面由 general-pieces 插件照着画。讲解词里的每个数都来自核验过的结果——研究里模型自己写的
 * 承接语和核验过的图矛盾过，所以这里不让模型写数。
 */
import type { SceneScript } from '@learna/contracts'
import { footprintOf, runGridActions, type GridAction, type GridPiece } from './grid-kernel'
import type { PiecesRequest } from './request'

export const GENERAL_PIECES_MODEL = 'general-pieces'

/** 核验通过的剪拼结果（工具的 ok 分支） */
export interface SolvedPieces {
  ok: true
  actions: GridAction[]
  resets: number
}

const PADDING = 16
/** 画布上限：手机上约 360×250 的可视区域 */
const MAX_WIDTH = 336
const MAX_HEIGHT = 232
const MAX_CELL = 46

interface Canvas {
  width: number
  height: number
  scale: number
  extentHeight: number
}

export function buildPiecesScript(solved: SolvedPieces, request: PiecesRequest, fingerprint: string): SceneScript {
  const { source, target } = request
  const cuts = solved.actions.filter((action) => action.op === 'split')
  const afterCuts = runGridActions(source, target, cuts)
  const final = runGridActions(source, target, solved.actions)
  const canvas = fitCanvas(source, target)

  const positionOf = (piece: GridPiece) => {
    const [width, height] = footprintOf(piece)
    return {
      x: round(PADDING + (piece.x + width / 2) * canvas.scale),
      y: round(PADDING + (canvas.extentHeight - (piece.y + height / 2)) * canvas.scale),
    }
  }
  const params: Record<string, number> = { area: source.width * source.height, cutCount: cuts.length, pieceCount: final.pieces.length }
  const paper = { id: 'p', x: 0, y: 0, baseWidth: source.width, baseHeight: source.height, turned: false }
  Object.assign(params, {
    canvasWidth: canvas.width,
    canvasHeight: canvas.height,
    w_p: round(paper.baseWidth * canvas.scale),
    h_p: round(paper.baseHeight * canvas.scale),
  })
  const pieceFigures = afterCuts.pieces.map((piece) => {
    params[`w_${piece.id}`] = round(piece.baseWidth * canvas.scale)
    params[`h_${piece.id}`] = round(piece.baseHeight * canvas.scale)
    return { id: piece.id, kind: 'point' as const, ...positionOf(piece) }
  })
  const turnedIds = final.pieces.filter((piece) => piece.turned).map((piece) => piece.id)
  const targetTop = round(PADDING + (canvas.extentHeight - target.height) * canvas.scale)
  const targetBottom = round(PADDING + canvas.extentHeight * canvas.scale)
  const targetRight = round(PADDING + target.width * canvas.scale)
  const describe = (width: number, height: number) => `横 ${width} 厘米、竖 ${height} 厘米`
  const sizes = final.pieces.map((piece) => describe(piece.baseWidth, piece.baseHeight))
  const sizesText = new Set(sizes).size === 1 ? `每块${sizes[0]}` : `分别是${sizes.join('，')}`

  return {
    version: 1,
    meta: { model: GENERAL_PIECES_MODEL, fingerprint, title: '剪拼 · 动画讲解', problemText: request.question },
    params,
    figures: [
      { id: 'p', kind: 'point', ...positionOf(paper) },
      ...pieceFigures,
      { id: 'targetTop', kind: 'segment', x1: PADDING, y1: targetTop, x2: targetRight, y2: targetTop, dashed: true },
      { id: 'targetBottom', kind: 'segment', x1: PADDING, y1: targetBottom, x2: targetRight, y2: targetBottom, dashed: true },
      { id: 'targetLeft', kind: 'segment', x1: PADDING, y1: targetTop, x2: PADDING, y2: targetBottom, dashed: true },
      { id: 'targetRight', kind: 'segment', x1: targetRight, y1: targetTop, x2: targetRight, y2: targetBottom, dashed: true },
    ],
    stages: [
      {
        id: 's0-paper',
        narration: `一张${describe(source.width, source.height)}的纸。虚线框是要拼成的${describe(target.width, target.height)}的长方形，面积一样大。剪开能不能拼过去？`,
        // 第 0 幕把每块的位置和方向都写全，「重来」回到这里就能恢复原样。
        commands: [
          { op: 'show', target: 'p' },
          ...afterCuts.pieces.flatMap((piece) => [
            { op: 'hide' as const, target: piece.id },
            { op: 'movePoint' as const, target: piece.id, ...positionOf(piece) },
            { op: 'setVar' as const, name: `turned_${piece.id}`, value: 0 },
          ]),
        ],
        asserts: [],
      },
      {
        id: 's1-cut',
        narration: `先剪开：剪 ${cuts.length} 刀，得到 ${final.pieces.length} 块，${sizesText}。剪开不会让面积变大或变小。`,
        commands: [
          { op: 'hide', target: 'p' },
          ...final.pieces.map((piece) => ({ op: 'show' as const, target: piece.id })),
        ],
        asserts: [],
      },
      {
        id: 's2-assemble',
        narration: `把每一块移到虚线框里${turnedIds.length > 0 ? `，其中 ${turnedIds.length} 块转了个直角` : ''}。正好铺满：没有重叠，也没有空缺。`,
        commands: [
          ...final.pieces.flatMap((piece) => [
            { op: 'movePoint' as const, target: piece.id, ...positionOf(piece) },
            { op: 'setVar' as const, name: `turned_${piece.id}`, value: piece.turned ? 1 : 0 },
          ]),
          { op: 'setVar', name: 'covered', value: final.covered },
        ],
        asserts: [{ kind: 'equals', actual: { kind: 'state', name: 'covered' }, expected: { kind: 'param', name: 'area' }, label: '拼好后盖满目标' }],
      },
      {
        id: 's3-conclusion',
        narration: `每块只是移动和转动，没有拉伸，所以面积不变：${describe(source.width, source.height)}和${describe(target.width, target.height)}都是 ${source.width * source.height} 平方厘米。`,
        commands: [],
        asserts: [],
      },
    ],
    interactions: [],
  }
}

/** 原纸和目标都从左下角起画；按较大的那个缩放，留出边距。 */
function fitCanvas(source: { width: number; height: number }, target: { width: number; height: number }): Canvas {
  const extentWidth = Math.max(source.width, target.width)
  const extentHeight = Math.max(source.height, target.height)
  const scale = Math.min(MAX_CELL, (MAX_WIDTH - PADDING * 2) / extentWidth, (MAX_HEIGHT - PADDING * 2) / extentHeight)
  return { width: round(extentWidth * scale + PADDING * 2), height: round(extentHeight * scale + PADDING * 2), scale, extentHeight }
}

function round(value: number): number {
  return Number(value.toFixed(2))
}
