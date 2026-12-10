/**
 * 通用演示的整数格算核（S18 通用道）：矩形纸在整数格上剪开、转直角、平移，盖没盖住目标全由这里数格子判定。
 *
 * 为什么是整数格：孩子给的纸条尺寸都是整厘米，一格一格数，「有没有重叠、有没有空缺」就是确定的事，
 * 不必做任意多边形的布尔运算。坐标一律在这里求出——模型只说怎么剪、怎么摆，不写坐标。
 */

export interface GridSize {
  width: number
  height: number
}

export interface GridPiece {
  id: string
  /** 左下角位置，y 向上 */
  x: number
  y: number
  /** 剪下来时的宽高 */
  baseWidth: number
  baseHeight: number
  /** 是否转过 90 度。这是最终方向：同一块再摆一次同样的位置是空操作，不会转回去 */
  turned: boolean
}

/** 工具层的动作：剪开、按坐标摆放。模型提的就是这两种，再由工具换算成场景脚本命令 */
export type GridAction =
  | { op: 'split'; id: string; axis: 'x' | 'y'; at: number }
  | { op: 'place'; id: string; turn: 0 | 1; x: number; y: number }

export interface GridState {
  pieces: GridPiece[]
  /** 目标里被盖住的格数 */
  covered: number
  holes: number
  overlap: number
  outside: number
  exact: boolean
}

/** 模型「贴着另一块摆」的说法：贴到另一块的上、下、左、右 */
export interface AgainstPlacement {
  id: string
  turn: 0 | 1
  against: string
  side: 'above' | 'below' | 'left' | 'right'
  /** 默认上下摆时左边缘对齐、左右摆时下边缘对齐；end 表示对齐另一头 */
  align?: 'start' | 'end'
}

const MAX_CELLS = 64
const MAX_ACTIONS = 24

/** 一块当前占的宽和高：转过 90 度的块宽高互换。 */
export function footprintOf(piece: GridPiece): [number, number] {
  return piece.turned ? [piece.baseHeight, piece.baseWidth] : [piece.baseWidth, piece.baseHeight]
}

function isSize(size: GridSize): boolean {
  return Number.isInteger(size.width) && Number.isInteger(size.height) && size.width > 0 && size.height > 0 && size.width <= MAX_CELLS && size.height <= MAX_CELLS
}

function findPiece(pieces: GridPiece[], id: string): GridPiece {
  const piece = pieces.find((entry) => entry.id === id)
  if (!piece) {
    throw new Error(`碎片不存在：${id}`)
  }
  return piece
}

function applyCut(pieces: GridPiece[], action: Extract<GridAction, { op: 'split' }>): GridPiece[] {
  const part = findPiece(pieces, action.id)
  const [width, height] = footprintOf(part)
  const span = action.axis === 'x' ? width : height
  if (!['x', 'y'].includes(action.axis) || !Number.isInteger(action.at) || action.at <= 0 || action.at >= span) {
    throw new Error('切线须在碎片内部：at 是距这块碎片左边缘（x）或下边缘（y）的整数格数')
  }
  // 剪出来的两块以剪开时的方向为准；被剪开的那块不再存在。
  const child = { baseWidth: width, baseHeight: height, turned: false }
  if (action.axis === 'x') {
    return [
      ...pieces.filter((piece) => piece !== part),
      { ...child, id: `${action.id}0`, x: part.x, y: part.y, baseWidth: action.at },
      { ...child, id: `${action.id}1`, x: part.x + action.at, y: part.y, baseWidth: width - action.at },
    ]
  }
  return [
    ...pieces.filter((piece) => piece !== part),
    { ...child, id: `${action.id}0`, x: part.x, y: part.y, baseHeight: action.at },
    { ...child, id: `${action.id}1`, x: part.x, y: part.y + action.at, baseHeight: height - action.at },
  ]
}

function applyPlacement(pieces: GridPiece[], action: Extract<GridAction, { op: 'place' }>): GridPiece[] {
  const part = findPiece(pieces, action.id)
  if (![0, 1].includes(action.turn) || !Number.isInteger(action.x) || !Number.isInteger(action.y) || Math.abs(action.x) > MAX_CELLS || Math.abs(action.y) > MAX_CELLS) {
    throw new Error('摆放要给出 turn（0 或 1）和整数坐标 x、y')
  }
  return pieces.map((piece) => (piece === part ? { ...piece, x: action.x, y: action.y, turned: action.turn === 1 } : piece))
}

/** 从一张原纸起按顺序执行动作，最后数格子。任何非法动作直接抛出原因（这些原因会原样交回模型）。 */
export function runGridActions(source: GridSize, target: GridSize, actions: GridAction[]): GridState {
  if (!isSize(source) || !isSize(target)) {
    throw new Error(`原纸和目标的宽高须是 1 到 ${MAX_CELLS} 的整数`)
  }
  if (actions.length > MAX_ACTIONS) {
    throw new Error(`动作超过 ${MAX_ACTIONS} 个`)
  }
  let pieces: GridPiece[] = [{ id: 'p', x: 0, y: 0, baseWidth: source.width, baseHeight: source.height, turned: false }]
  for (const action of actions) {
    if (action.op === 'split') {
      pieces = applyCut(pieces, action)
    } else {
      pieces = applyPlacement(pieces, action)
    }
  }
  const cells = new Map<string, number>()
  for (const piece of pieces) {
    const [width, height] = footprintOf(piece)
    for (let column = piece.x; column < piece.x + width; column++) {
      for (let row = piece.y; row < piece.y + height; row++) {
        cells.set(`${column}:${row}`, (cells.get(`${column}:${row}`) ?? 0) + 1)
      }
    }
  }
  let covered = 0
  let overlap = 0
  let outside = 0
  for (const [cell, times] of cells) {
    const [column, row] = cell.split(':').map(Number)
    const inside = column >= 0 && row >= 0 && column < target.width && row < target.height
    if (!inside) {
      outside += times
    } else {
      covered += 1
      overlap += times - 1
    }
  }
  return {
    pieces,
    covered,
    holes: target.width * target.height - covered,
    overlap,
    outside,
    exact: covered === target.width * target.height && overlap === 0 && outside === 0,
  }
}

/** 「贴着另一块摆」换算成坐标：先按 turn 转好，再贴到另一块的上、下、左、右。 */
export function placeAgainst(request: AgainstPlacement, pieces: GridPiece[]): { x: number; y: number } {
  const me = findPiece(pieces, request.id)
  const other = findPiece(pieces, request.against)
  const [baseWidth, baseHeight] = footprintOf(me)
  const width = request.turn === 1 ? baseHeight : baseWidth
  const height = request.turn === 1 ? baseWidth : baseHeight
  const [otherWidth, otherHeight] = footprintOf(other)
  const alignEnd = request.align === 'end'
  const spots = {
    above: { x: alignEnd ? other.x + otherWidth - width : other.x, y: other.y + otherHeight },
    below: { x: alignEnd ? other.x + otherWidth - width : other.x, y: other.y - height },
    right: { x: other.x + otherWidth, y: alignEnd ? other.y + otherHeight - height : other.y },
    left: { x: other.x - width, y: alignEnd ? other.y + otherHeight - height : other.y },
  } as const
  const spot = spots[request.side]
  if (!spot) {
    throw new Error('side 只能是 above、below、left、right')
  }
  return spot
}

/** 进度：目标里被好好盖住的格数。叠在一起或放到外面都不算，比上一步多才算有进展。 */
export function progressOf(state: GridState): number {
  return state.covered - state.overlap - state.outside
}

export function cutCountOf(actions: GridAction[]): number {
  return actions.filter((action) => action.op === 'split').length
}

/**
 * 目标区域的俯视图（从上到下每行）：给模型看的 ASCII 图，· 是空缺，字母是碎片。
 * 目标太大或碎片太多时不画，免得提示被一张大图占满。
 */
export function gridPicture(pieces: GridPiece[], target: GridSize, cellLimit = 256): string[] | null {
  if (target.width * target.height > cellLimit || pieces.length > 26) {
    return null
  }
  const grid = Array.from({ length: target.height }, () => Array<string>(target.width).fill('·'))
  pieces.forEach((piece, index) => {
    const [width, height] = footprintOf(piece)
    for (let column = Math.max(0, piece.x); column < Math.min(target.width, piece.x + width); column++) {
      for (let row = Math.max(0, piece.y); row < Math.min(target.height, piece.y + height); row++) {
        grid[row][column] = String.fromCharCode(97 + index)
      }
    }
  })
  return grid.slice().reverse().map((row) => row.join(''))
}
