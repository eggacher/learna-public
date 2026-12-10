/**
 * 分块重排的场景脚本（S18 通用道）：把算核核验过的排布翻译成 SceneScript。
 *
 * 每块是一个点（尖端的位置），转角记在状态里，画面由 general-wedges 插件照着画。
 * 一级份数占两幕：先看原图（圆或多边形被从中心切开），再看交错排开的条带；
 * 讲解词里的数全部来自核验过的结果。
 */
import type { SceneScript } from '@learna/contracts'
import type { WedgeStage } from './wedges-tool'

export const GENERAL_WEDGES_MODEL = 'general-wedges'

/** 核验通过的排布（工具的 ok 分支） */
export interface SolvedWedges {
  ok: true
  shape: 'arc' | 'chord'
  radius: number | null
  stages: WedgeStage[]
}

const PADDING = 16
const MAX_WIDTH = 336
/** 半径在画面上的上限 */
const MAX_RADIUS_PX = 58

type Command = SceneScript['stages'][number]['commands'][number]

export function buildWedgesScript(solved: SolvedWedges, question: string, fingerprint: string): SceneScript {
  const unitRadius = solved.radius ?? 1
  const finest = solved.stages[solved.stages.length - 1]
  // 最细那一级排开后最宽，按它定比例；半径再封个顶，免得小份数的圆撑出画面。
  const scale = Math.min(MAX_RADIUS_PX / unitRadius, (MAX_WIDTH - PADDING * 2) / finest.baseOverRadius / unitRadius)
  const radiusPx = unitRadius * scale
  const centerX = MAX_WIDTH / 2
  const centerY = PADDING + radiusPx
  const params: Record<string, number> = {
    radiusPx: round(radiusPx),
    arc: solved.shape === 'arc' ? 1 : 0,
    canvasWidth: MAX_WIDTH,
    canvasHeight: round(radiusPx * 2 + PADDING * 2),
  }

  const pieceIds = solved.stages.map((stage) => Array.from({ length: stage.count }, (_, index) => `${String.fromCharCode(97 + solved.stages.indexOf(stage))}${index}`))
  solved.stages.forEach((stage, index) => {
    params[`n_${index}`] = stage.count
  })
  const circleAngle = (count: number, index: number) => (-360 * index) / count

  const stages = solved.stages.flatMap((stage, index) => {
    const ids = pieceIds[index]
    const rest = solved.stages.flatMap((other, otherIndex) => (otherIndex === index ? [] : pieceIds[otherIndex]))
    const circle: SceneScript['stages'][number] = {
      id: `s${index * 2}-whole`,
      narration: circleNarration(solved.shape, stage.count),
      commands: [
        ...rest.map((id) => ({ op: 'hide' as const, target: id })),
        ...ids.flatMap((id, piece) => [
          { op: 'show' as const, target: id },
          { op: 'movePoint' as const, target: id, x: round(centerX), y: round(centerY) },
          { op: 'setVar' as const, name: `deg_${id}`, value: round(circleAngle(stage.count, piece)) },
        ]),
      ],
      asserts: [],
    }
    const strip: SceneScript['stages'][number] = {
      id: `s${index * 2 + 1}-strip`,
      narration: stripNarration(solved, index),
      commands: ids.flatMap((id, piece) => {
        const [x, y, degrees] = stage.poses[piece]
        const start = circleAngle(stage.count, piece)
        // 转角取离原图最近的那一个，动画不会多转一整圈。
        const end = -degrees + 360 * Math.round((start + degrees) / 360)
        return [
          { op: 'movePoint' as const, target: id, x: round(centerX + (x * scale - (stage.base * scale) / 2)), y: round(centerY - y * scale) },
          { op: 'setVar' as const, name: `deg_${id}`, value: round(end) },
        ] satisfies Command[]
      }),
      asserts: [],
    }
    return [circle, strip]
  })

  return {
    version: 1,
    meta: {
      model: GENERAL_WEDGES_MODEL,
      fingerprint,
      title: solved.shape === 'arc' ? '圆面积 · 动画讲解' : `正${solved.stages[0].count}边形 · 动画讲解`,
      problemText: question,
    },
    params,
    figures: pieceIds.flat().map((id) => ({ id, kind: 'point' as const, x: round(centerX), y: round(centerY) })),
    stages: [...stages, { id: 's-last-conclusion', narration: conclusionNarration(solved), commands: [], asserts: [] }],
    interactions: [],
  }
}

function circleNarration(shape: 'arc' | 'chord', count: number): string {
  return shape === 'arc'
    ? `把圆从圆心切成 ${count} 块一样大的扇形。每一块两边的半径一样长。`
    : `从中心出发，把正${count}边形切成 ${count} 块一样的三角形。`
}

function stripNarration(solved: SolvedWedges, index: number): string {
  if (solved.shape === 'chord') {
    return '把三角形一块朝上、一块朝下交错排开，拼成一个平行四边形。每一块只是移动和转动，面积没有变。'
  }
  return index === 0
    ? '把扇形一块朝上、一块朝下交错排开。上下两边还是弯的，所以还不是真正的长方形。每一块只是移动和转动，面积没有变。'
    : '再交错排开。这次上下两边平多了，整个图形更接近长方形。'
}

function conclusionNarration(solved: SolvedWedges): string {
  if (solved.shape === 'chord') {
    return '平行四边形的底是半个周长，高是从中心到边的距离。所以面积等于半周长乘边心距。'
  }
  const radius = solved.radius
  return radius !== null
    ? `分得越细越接近长方形：底是半个周长 πr，高是半径 r，面积就是 πr²。半径 ${radius} 厘米，面积是 ${radius * radius}π 平方厘米。`
    : '分得越细越接近长方形：底接近半个周长 πr，高接近半径 r，所以圆的面积是 πr²。'
}

function round(value: number): number {
  return Number(value.toFixed(2))
}
