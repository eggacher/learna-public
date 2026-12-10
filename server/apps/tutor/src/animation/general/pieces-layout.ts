/**
 * 矩形剪拼的「整体摆法」（S18 通用道）：模型只说哪几块排成一行、几行上下叠，这里算出每块的坐标。
 *
 * 每块转不转由这里把各种组合试一遍再取能排满的：研究里模型稳定偏向「全转」，让它自己定方向总是定不对。
 * 和目标对不上时不硬摆，说明差在哪，交回模型改。
 */
import { footprintOf, type GridAction, type GridPiece, type GridSize } from './grid-kernel'
import { isRecord } from './prompts'
import type { Checked } from './checked'

export interface LayoutCandidate {
  /** 从上到下每一行，每行从左到右的碎片 id */
  layout: string[][]
  /** 模型写明了方向的块（最终方向）；没写的由程序穷举 */
  turn: Record<string, 0 | 1>
}

const MAX_CANDIDATES = 8
const MAX_ROWS = 16
/** 未定方向的块超过这个数就不再穷举（2 的幂），一律按不转处理 */
const MAX_UNSET_PIECES = 5

/** 一次提交可以是几种候选摆法，也可以只是一种；每种的形状不合规就整份退回。 */
export function readLayoutCandidates(answer: unknown): Checked<LayoutCandidate[]> {
  if (!isRecord(answer)) {
    return { ok: false, reason: '整体摆法要写成 {"layout":[["碎片id",…],…]}：从上到下每一行，每行从左到右' }
  }
  const source = Array.isArray(answer.candidates) ? answer.candidates : [answer]
  const candidates: LayoutCandidate[] = []
  for (const entry of source.slice(0, MAX_CANDIDATES)) {
    const candidate = readOneLayout(entry)
    if (!candidate.ok) {
      return candidate
    }
    candidates.push(candidate.value)
  }
  return { ok: true, value: candidates }
}

function readOneLayout(entry: unknown): Checked<LayoutCandidate> {
  if (!isRecord(entry) || !Array.isArray(entry.layout) || entry.layout.length === 0 || entry.layout.length > MAX_ROWS) {
    return { ok: false, reason: '整体摆法要写成 {"layout":[["碎片id",…],…]}：从上到下每一行，每行从左到右' }
  }
  const layout: string[][] = []
  for (const row of entry.layout) {
    if (!Array.isArray(row) || row.length === 0 || row.some((id) => typeof id !== 'string')) {
      return { ok: false, reason: '整体摆法里每一行都要是碎片 id 的数组' }
    }
    layout.push(row as string[])
  }
  const turn: Record<string, 0 | 1> = {}
  if (isRecord(entry.turn)) {
    for (const [id, value] of Object.entries(entry.turn)) {
      if (value === 0 || value === 1) {
        turn[id] = value
      }
    }
  }
  return { ok: true, value: { layout, turn } }
}

/** 没写明方向的块，列出所有「转 / 不转」的组合，全不转排最前。 */
export function* orientationChoices(candidate: LayoutCandidate, pieces: GridPiece[]): Generator<Record<string, 0 | 1>> {
  const unset = pieces.map((piece) => piece.id).filter((id) => candidate.turn[id] === undefined)
  if (unset.length > MAX_UNSET_PIECES) {
    yield { ...candidate.turn }
    return
  }
  for (let mask = 0; mask < 2 ** unset.length; mask++) {
    const chosen = Object.fromEntries(unset.map((id, bit) => [id, ((mask >> bit) & 1) as 0 | 1]))
    yield { ...candidate.turn, ...chosen }
  }
}

/** 按行和方向算出每块的坐标（最终方向）。算得通也要再过算核，这里只负责把摆法翻译成动作。 */
export function layoutPlacements(candidate: LayoutCandidate, pieces: GridPiece[], target: GridSize): Checked<GridAction[]> {
  const listed = candidate.layout.flat()
  const known = pieces.map((piece) => piece.id)
  if (listed.length !== known.length || known.some((id) => listed.filter((entry) => entry === id).length !== 1)) {
    return { ok: false, reason: '整体摆法里每块碎片都要恰好出现一次' }
  }
  const sizeOf = (id: string): [number, number] => {
    const piece = pieces.find((entry) => entry.id === id) ?? pieces[0]
    return candidate.turn[id] === 1 ? [piece.baseHeight, piece.baseWidth] : [piece.baseWidth, piece.baseHeight]
  }
  const rowShapes: { width: number; height: number }[] = []
  for (const [index, row] of candidate.layout.entries()) {
    const sizes = row.map(sizeOf)
    if (new Set(sizes.map((size) => size[1])).size > 1) {
      return { ok: false, reason: `从上往下第 ${index + 1} 行里各块高度不一样（${row.map((id, i) => `${id} 高 ${sizes[i][1]}`).join('、')}），会留出空缺` }
    }
    rowShapes.push({ width: sizes.reduce((sum, size) => sum + size[0], 0), height: sizes[0][1] })
  }
  if (new Set(rowShapes.map((shape) => shape.width)).size > 1) {
    return { ok: false, reason: `各行宽度不一样（${rowShapes.map((shape, index) => `第 ${index + 1} 行宽 ${shape.width}`).join('、')}），会留出空缺` }
  }
  const width = rowShapes[0].width
  const height = rowShapes.reduce((sum, shape) => sum + shape.height, 0)
  if (width !== target.width || height !== target.height) {
    return { ok: false, reason: `按这个摆法排出来是宽 ${width} × 高 ${height}，目标是宽 ${target.width} × 高 ${target.height}` }
  }
  // 最下面一行贴着目标底边，往上逐行叠。
  const rowBottoms: number[] = []
  let bottom = 0
  for (const shape of rowShapes.slice().reverse()) {
    rowBottoms.unshift(bottom)
    bottom += shape.height
  }
  const placements: GridAction[] = []
  candidate.layout.forEach((row, index) => {
    let x = 0
    for (const id of row) {
      placements.push({ op: 'place', id, turn: candidate.turn[id] === 1 ? 1 : 0, x, y: rowBottoms[index] })
      x += sizeOf(id)[0]
    }
  })
  return { ok: true, value: placements }
}

/** 一句话说出这种摆法的结构：几行，每行几块。 */
export function describeLayout(layout: string[][]): string {
  const counts = layout.map((row) => row.length)
  const perRow = new Set(counts).size === 1 ? `每行 ${counts[0]} 块` : `各行依次 ${counts.join('、')} 块`
  return `${layout.length} 行，${perRow}`
}

/** 现在各块的大小（剪下来时的方向）。 */
export function describeSizes(pieces: GridPiece[]): string {
  return pieces.map((piece) => `${piece.id} 宽 ${piece.baseWidth} × 高 ${piece.baseHeight}`).join('、')
}

/** 给模型看的碎片清单：位置、两个方向各自的宽高、现在处在哪个方向。 */
export function describePieces(pieces: GridPiece[]): Record<string, unknown>[] {
  return pieces.map((piece) => ({
    id: piece.id,
    左下角: [piece.x, piece.y],
    原来的方向: `宽 ${piece.baseWidth} × 高 ${piece.baseHeight}`,
    '转过 90 度的方向': `宽 ${piece.baseHeight} × 高 ${piece.baseWidth}`,
    现在: piece.turned ? '现在是转过 90 度的方向' : '现在是原来的方向',
  }))
}

export { footprintOf }
