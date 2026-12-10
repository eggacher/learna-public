/**
 * Executor 工具箱（S18 拍板 #6）：几何/代数/布局/断言四类算核工具的唯一入口。
 *
 * 红线：LLM 不自己算数——它只报「我想算什么」（工具名 + 入参），
 * 数值一律由这里的纯函数算出再喂回去。工具结果同时是 Verifier 的复算依据：
 * 同一实现，生成时算一遍、验证时再算一遍，对不上就是脚本坏了。
 */
import type { SceneCommand } from '@learna/contracts'
import { dist, midpoint, reflectAcrossHorizontal, solveLinearEquation, integerPairsSumProduct } from '../math-kernels'

export interface ToolResult {
  ok: boolean
  /** 工具产出的数值/坐标结果；失败时为 null */
  value: unknown
  /** 失败时的可读理由，会原样回给模型改参数 */
  reason?: string
}

export interface ToolSpec {
  name: string
  description: string
  /** 参数名列表（校验用，也用于拼提示词） */
  params: string[]
}

/** 工具清单即提示词素材：Executor 的系统提示从这份清单生成，避免两处漂移。 */
export const TOOL_SPECS: ToolSpec[] = [
  { name: 'reflectAcrossHorizontal', description: '点关于水平线 y=y0 的对称点', params: ['x', 'y', 'y0'] },
  { name: 'midpoint', description: '两点中点', params: ['x1', 'y1', 'x2', 'y2'] },
  { name: 'distance', description: '两点距离', params: ['x1', 'y1', 'x2', 'y2'] },
  { name: 'solveLinearEquation', description: '解一元一次方程 a·x + b = c', params: ['a', 'b', 'c'] },
  { name: 'integerPairsSumProduct', description: '两自然数和为 sum 积为 product 的整数解（鸡兔同笼同构）', params: ['sum', 'product'] },
  { name: 'gridLayout', description: 'n 个对象排成每行 cols 个的网格坐标', params: ['n', 'cols', 'cellWidth', 'cellHeight'] },
  { name: 'labelPlace', description: '给点配不出界的标签锚点（画布 width×height）', params: ['x', 'y', 'width', 'height'] },
]

/** 布局/标签工具（与 math-kernels 分开：它们是画布辅助，不是数学事实）。 */
export function gridLayout(n: number, cols: number, cellWidth: number, cellHeight: number): { x: number; y: number }[] {
  if (!Number.isInteger(n) || !Number.isInteger(cols) || n <= 0 || cols <= 0) return []
  return Array.from({ length: n }, (_, index) => ({
    x: (index % cols) * cellWidth,
    y: Math.floor(index / cols) * cellHeight,
  }))
}

export function labelPlace(x: number, y: number, width: number, height: number): { x: number; y: number; anchor: string } {
  const below = y + 22 < height
  if (below) return { x, y: y + 22, anchor: 'middle' }
  return { x, y: Math.max(12, y - 14), anchor: 'middle' }
}

/** 统一入口：入参不齐/名字未知都返回可读失败，绝不抛异常打断 ReAct 循环。 */
export function runTool(name: string, args: Record<string, unknown>): ToolResult {
  const numberOr = (key: string): number | null => {
    const value = args[key]
    return typeof value === 'number' && Number.isFinite(value) ? value : null
  }
  try {
    switch (name) {
      case 'reflectAcrossHorizontal': {
        const x = numberOr('x')
        const y = numberOr('y')
        const y0 = numberOr('y0')
        if (x === null || y === null || y0 === null) return fail('需要数字入参 x,y,y0')
        const mirrored = reflectAcrossHorizontal({ x, y }, y0)
        return { ok: true, value: mirrored }
      }
      case 'midpoint': {
        const coords = readCoords(args)
        if (!coords) return fail('需要数字入参 x1,y1,x2,y2')
        const [x1, y1, x2, y2] = coords
        return { ok: true, value: midpoint({ x: x1, y: y1 }, { x: x2, y: y2 }) }
      }
      case 'distance': {
        const coords = readCoords(args)
        if (!coords) return fail('需要数字入参 x1,y1,x2,y2')
        const [x1, y1, x2, y2] = coords
        return { ok: true, value: dist({ x: x1, y: y1 }, { x: x2, y: y2 }) }
      }
      case 'solveLinearEquation': {
        const a = numberOr('a')
        const b = numberOr('b')
        const c = numberOr('c')
        if (a === null || b === null || c === null) return fail('需要数字入参 a,b,c')
        const solved = solveLinearEquation(a, b, c)
        return solved.ok ? { ok: true, value: solved.value } : fail(solved.reason)
      }
      case 'integerPairsSumProduct': {
        const sum = numberOr('sum')
        const product = numberOr('product')
        if (sum === null || product === null) return fail('需要数字入参 sum,product')
        const solved = integerPairsSumProduct(sum, product)
        return solved.ok ? { ok: true, value: solved.value } : fail(solved.reason)
      }
      case 'gridLayout': {
        const n = numberOr('n')
        const cols = numberOr('cols')
        const cellWidth = numberOr('cellWidth')
        const cellHeight = numberOr('cellHeight')
        if (n === null || cols === null || cellWidth === null || cellHeight === null) return fail('需要数字入参 n,cols,cellWidth,cellHeight')
        const placed = gridLayout(n, cols, cellWidth, cellHeight)
        if (placed.length === 0) return fail('n 与 cols 必须是正整数')
        return { ok: true, value: placed }
      }
      case 'labelPlace': {
        const x = numberOr('x')
        const y = numberOr('y')
        const width = numberOr('width')
        const height = numberOr('height')
        if (x === null || y === null || width === null || height === null) return fail('需要数字入参 x,y,width,height')
        return { ok: true, value: labelPlace(x, y, width, height) }
      }
      default:
        return fail(`未知工具 ${name}，可用：${TOOL_SPECS.map((spec) => spec.name).join(', ')}`)
    }
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error))
  }
}

function fail(reason: string): ToolResult {
  return { ok: false, value: null, reason }
}

/** 读四个坐标入参；缺一或非有限数返回 null（由调用方给可读失败）。 */
function readCoords(args: Record<string, unknown>): [number, number, number, number] | null {
  const keys = ['x1', 'y1', 'x2', 'y2'] as const
  const values = keys.map((key) => args[key])
  if (values.some((value) => typeof value !== 'number' || !Number.isFinite(value))) return null
  return values as [number, number, number, number]
}

/** 断言命令的构造帮助：Executor 组幕时用它，保证 asserts 只来自工具结果而非模型编数。 */
export function makeAssertCommand(stageId: string): SceneCommand {
  return { op: 'setVar', name: `stage_${stageId}_done`, value: 1 }
}
