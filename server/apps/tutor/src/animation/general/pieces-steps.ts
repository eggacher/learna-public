/**
 * 矩形剪拼的单步处理（S18 通用道）：剪开、摆放、整体摆法、从头再来各自的核对与反馈。
 * 这里只决定「这一步收不收、怎么向模型解释」，执行循环在 pieces-tool.ts。
 */
import { cutCountOf, footprintOf, placeAgainst, progressOf, runGridActions, type GridAction, type GridPiece, type GridState } from './grid-kernel'
import { type Checked, checkedOf } from './checked'
import { describeLayout, describeSizes, layoutPlacements, orientationChoices, readLayoutCandidates } from './pieces-layout'
import { readIndex } from './prompts'
import type { PiecesRequest } from './request'

const MAX_RESETS = 2

export { MAX_RESETS }

type Effect = '改善' | '变差' | '有变化但没有更接近目标' | '没有产生任何变化'

/**
 * 单步处理的结果：收下了就带动作和新局面；没收回说明原因。
 * changed 说这一步有没有让局面真的变化：合法但原地不动的摆放会被收下（changed 为 false），制作进度不把它算作一步。
 */
export type StepOutcome =
  | { accepted: true; progressed: boolean; changed: boolean; action: GridAction; feedback: string; next: GridState }
  | { accepted: false; progressed: false; feedback: string; next: GridState }

/** 单个剪开或摆放动作：空操作不记入；拼满了但不合题目要求的也不记入，原因交回模型。 */
export function stepOnce(raw: Record<string, unknown>, request: PiecesRequest, actions: GridAction[], state: GridState): StepOutcome {
  const action = raw.op === 'split' ? readCut(raw) : toPlacement(raw, state.pieces)
  if (!action.ok) {
    return { accepted: false, progressed: false, feedback: `这个动作不合法：${action.reason}`, next: state }
  }
  if (cutCountOf([...actions, action.value]) > request.cuts) {
    return { accepted: false, progressed: false, feedback: '这个动作不合法：剪的刀数超过了题目允许', next: state }
  }
  const next = checkedOf(() => runGridActions(request.source, request.target, [...actions, action.value]))
  if (!next.ok) {
    return { accepted: false, progressed: false, feedback: `这个动作不合法：${next.reason}`, next: state }
  }
  const effect = classifyStep(state, next.value)
  const problem = next.value.exact ? unmetRequirements(request, [...actions, action.value], next.value) : null
  if (problem) {
    return { accepted: false, progressed: false, feedback: `这样摆是拼满了，但${problem}。请换一种剪法或摆法。`, next: state }
  }
  if (action.value.op === 'split') {
    const born = next.value.pieces.filter((piece) => state.pieces.every((old) => old.id !== piece.id))
    // 剪开本来就不会多盖住格子：照实说剪成了什么、下一步该做什么，免得模型以为剪错了。
    return { accepted: true, progressed: false, changed: true, action: action.value, feedback: `剪开了：${action.value.id} 变成 ${born.map((piece) => piece.id).join(' 和 ')}。剪开本身不会多盖住目标，接下来摆放碎片。`, next: next.value }
  }
  return {
    accepted: true,
    progressed: effect === '改善',
    changed: effect !== '没有产生任何变化',
    action: action.value,
    feedback: describeStep(action.value.id, effect, state, next.value),
    next: next.value,
  }
}

export function readCut(raw: Record<string, unknown>): Checked<GridAction> {
  if (typeof raw.id !== 'string' || (raw.axis !== 'x' && raw.axis !== 'y') || readIndex(raw.at) === null) {
    return { ok: false, reason: '剪开要写 id、axis（x 或 y）和整数 at' }
  }
  return { ok: true, value: { op: 'split', id: raw.id, axis: raw.axis, at: raw.at as number } }
}

/** 摆放：按坐标，或者「贴着另一块」由算核换算成坐标。turn 是最终方向。 */
function toPlacement(raw: Record<string, unknown>, pieces: GridPiece[]): Checked<GridAction> {
  if (typeof raw.id !== 'string') {
    return { ok: false, reason: '动作里没有写碎片 id' }
  }
  const turn = raw.turn === 1 ? 1 : 0
  if (raw.against !== undefined) {
    const side = raw.side
    if (typeof raw.against !== 'string' || (side !== 'above' && side !== 'below' && side !== 'left' && side !== 'right')) {
      return { ok: false, reason: '贴着摆要写 against（另一块碎片的 id）和 side（above、below、left、right）' }
    }
    const spot = checkedOf(() => placeAgainst({ id: raw.id as string, turn, against: raw.against as string, side, align: raw.align === 'end' ? 'end' : 'start' }, pieces))
    return spot.ok ? { ok: true, value: { op: 'place', id: raw.id as string, turn, x: spot.value.x, y: spot.value.y } } : spot
  }
  const x = readIndex(raw.x)
  const y = readIndex(raw.y)
  if (x === null || y === null) {
    return { ok: false, reason: '摆放要给出整数坐标 x、y，或者用 against、side 贴着另一块摆' }
  }
  return { ok: true, value: { op: 'place', id: raw.id, turn, x, y } }
}

/** 整体摆法：几种候选逐一核对，每种里每块转或不转的各种组合都试；第一种刚好排满又合题目要求的生效。 */
export function arrangePieces(raw: Record<string, unknown>, request: PiecesRequest, actions: GridAction[], state: GridState) {
  const candidates = readLayoutCandidates(raw)
  if (!candidates.ok) {
    return { applied: false, placements: [], next: state, feedback: `整体摆法不成立：${candidates.reason}` }
  }
  const failures = new Map<number, string>()
  for (const [index, candidate] of candidates.value.entries()) {
    for (const turns of orientationChoices(candidate, state.pieces)) {
      const placements = layoutPlacements({ ...candidate, turn: turns }, state.pieces, request.target)
      // 每种摆法只记第一条失败原因：各种转法逐条罗列会把真正的原因淹没。
      if (!placements.ok) {
        failures.set(index, failures.get(index) ?? `第 ${index + 1} 种（${describeLayout(candidate.layout)}）：${placements.reason}`)
        continue
      }
      const next = checkedOf(() => runGridActions(request.source, request.target, [...actions, ...placements.value]))
      if (!next.ok) {
        failures.set(index, failures.get(index) ?? `第 ${index + 1} 种（${describeLayout(candidate.layout)}）：${next.reason}`)
        continue
      }
      const problem = !next.value.exact ? '排出来没有刚好盖住目标' : unmetRequirements(request, [...actions, ...placements.value], next.value)
      if (problem) {
        failures.set(index, failures.get(index) ?? `第 ${index + 1} 种（${describeLayout(candidate.layout)}）：${next.value.exact ? `拼是拼满了，但${problem}` : problem}`)
        continue
      }
      return { applied: true, placements: placements.value, next: next.value, feedback: '' }
    }
  }
  const reported = [...failures.values()]
  const remainingCuts = request.cuts - cutCountOf(actions)
  const largestId = [...state.pieces].sort((a, b) => footprintOf(b)[0] * footprintOf(b)[1] - footprintOf(a)[0] * footprintOf(a)[1])[0]?.id ?? '纸'
  return {
    applied: false,
    placements: [],
    next: state,
    feedback: [
      reported.length ? `这 ${reported.length} 种摆法都排不满或不符合题目要求（每块转或不转的各种组合都试过了）——${reported.slice(0, 3).join('；')}${reported.length > 3 ? '；等' : ''}。` : '整体摆法里没有给出摆法。',
      `现在的块：${describeSizes(state.pieces)}。目标宽 ${request.target.width} 高 ${request.target.height}：每一行里各块的宽度加起来要等于 ${request.target.width}，各行的高度加起来要等于 ${request.target.height}。`,
      '请换一种分行、叠放的方式，或者换一种剪法。',
      request.equalPieces ? '题目要求各块一样大，先核对剪出来的块是不是一样大；不一样说明剪的位置不对。' : '',
      remainingCuts > 0
        ? `还可以再剪 ${remainingCuts} 刀，先剪够再排：比如在最大的那块 ${largestId} 上剪（${cutHints(request, state)}）。`
        : `如果现有这些块的大小怎么都排不出目标，就 {"op":"reset"} 从头再来，换一种剪法。`,
    ].join(''),
  }
}

export function resetPaper(resets: number, state: GridState, actions: GridAction[], request: PiecesRequest) {
  const firstCut = actions.find((action) => action.op === 'split') ?? null
  if (resets >= MAX_RESETS) {
    return { resets, restarted: false, previousFirstCut: firstCut, lastStep: `已经从头再来过 ${MAX_RESETS} 次，不能再来回重来了。${cutHints(request, state)}` }
  }
  const previous = `上一遍剪出的块是 ${describeSizes(state.pieces)}，没有排成目标`
  actions.length = 0
  return {
    resets: resets + 1,
    restarted: true,
    previousFirstCut: firstCut,
    lastStep: `已经从头再来：纸恢复成一张完整的原纸。${previous}；这一遍请换一种剪法或摆法，不要照上一遍再来。${cutHints(request, state)}`,
  }
}

/** 同一个剪法（同一块、同一方向、同一位置）。 */
export function sameCut(a: GridAction | null, b: GridAction | null): boolean {
  return a !== null && b !== null && a.op === 'split' && b.op === 'split' && a.id === b.id && a.axis === b.axis && a.at === b.at
}

/**
 * 按数据算出来的几个值得试的剪法位置：从中间剪，或按目标的宽、高来定。
 * 真实回放里模型重来三次都在同一处剪，从没换过位置；把候选摆出来，它才知道往哪换。
 */
export function cutHints(request: PiecesRequest, state: GridState): string {
  const largest = [...state.pieces].sort((a, b) => footprintOf(b)[0] * footprintOf(b)[1] - footprintOf(a)[0] * footprintOf(a)[1])[0]
  const [width, height] = largest ? footprintOf(largest) : [0, 0]
  const alongX = [...new Set([width / 2, request.target.height, request.target.width].filter((value) => Number.isInteger(value) && value > 0 && value < width))]
  const alongY = [...new Set([height / 2, request.target.width].filter((value) => Number.isInteger(value) && value > 0 && value < height))]
  const parts = [
    alongX.length > 0 ? `${largest?.id ?? '纸'}上竖着剪可以试 x=${alongX.join('、x=')}` : '',
    alongY.length > 0 ? `${largest?.id ?? '纸'}上横着剪可以试 y=${alongY.join('、y=')}` : '',
  ].filter(Boolean)
  return parts.length > 0 ? `可以试的剪法：${parts.join('；')}。` : ''
}

/** 题面写明的硬要求：剪几刀、分成几块、各块一样大。 */
function unmetRequirements(request: PiecesRequest, actions: GridAction[], state: GridState): string | null {
  const problems: string[] = []
  const used = cutCountOf(actions)
  if (request.exactCuts ? used !== request.cuts : used > request.cuts) {
    problems.push(`题目要求剪 ${request.cuts} 刀，现在是 ${used} 刀`)
  }
  if (request.pieces !== null && state.pieces.length !== request.pieces) {
    problems.push(`题目要求分成 ${request.pieces} 块，现在是 ${state.pieces.length} 块`)
  }
  if (request.equalPieces) {
    const first = state.pieces[0].baseWidth * state.pieces[0].baseHeight
    if (state.pieces.some((piece) => piece.baseWidth * piece.baseHeight !== first)) {
      problems.push('题目要求各块一样大，现在各块大小不一')
    }
  }
  return problems.length > 0 ? problems.join('；') : null
}

function classifyStep(before: GridState, after: GridState): Effect {
  if (JSON.stringify(before.pieces) === JSON.stringify(after.pieces)) {
    return '没有产生任何变化'
  }
  const gain = progressOf(after) - progressOf(before)
  return gain > 0 ? '改善' : gain < 0 ? '变差' : '有变化但没有更接近目标'
}

const trouble = (state: GridState) => `重叠 ${state.overlap} 格、越界 ${state.outside} 格`

function describeStep(id: string, effect: Effect, before: GridState, after: GridState): string {
  switch (effect) {
    case '没有产生任何变化':
      return `没有产生任何变化：碎片 ${id} 本来就在这个位置、这个方向。不要重复这个动作，换一种摆法。`
    case '变差':
      return `这一步让结果变差：现在${trouble(after)}（之前${trouble(before)}）。把这块碎片移到目标的空缺处。`
    case '有变化但没有更接近目标':
      return `有变化，但没有更接近目标：还是空缺 ${after.holes} 格，${trouble(after)}。`
    default:
      return `有改善：空缺从 ${before.holes} 格减到 ${after.holes} 格${after.overlap + after.outside > 0 ? `，但还有${trouble(after)}` : ''}。`
  }
}
