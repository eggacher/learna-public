/**
 * 通用演示的读题（S18 通用道）：模型判断这道题适合矩形剪拼还是分块重排，并读出题面条件。
 *
 * 读到的每个数都要在题面里有来历（尺寸是题面出现过的数、刀数块数与题面说的一致、半径等于题面给的
 * 半径或直径的一半）。研究阶段这一步只负责选对演示；生产上没有答案钥匙，这道护栏用来防止读错题却照画。
 */
import { isRecord, readIndex, readNumber, readText, type GeneralAsk } from './prompts'
import { mentionedCount, mentionedMeasure, mentionedPolygonEdges, numbersIn, orientationMismatch } from './request-text'

export interface PiecesRequest {
  kind: 'pieces'
  /** 孩子原话里的题目 */
  question: string
  source: { width: number; height: number }
  target: { width: number; height: number }
  /** 题面允许剪的刀数上限；没说就按最多 3 刀 */
  cuts: number
  /** 题面写明了「剪几刀」，就必须恰好剪这么多 */
  exactCuts: boolean
  /** 题面要求分成几块；没说就是 null */
  pieces: number | null
  /** 题面说了「一样大」「等分」：拼出来的各块必须一样大 */
  equalPieces: boolean
}

export interface WedgesRequest {
  kind: 'wedges'
  /** 孩子原话里的题目 */
  question: string
  shape: 'arc' | 'chord'
  /** 圆：两级递增的偶数份数；正多边形：只有它的边数 */
  counts: number[]
  radius: number | null
}

export interface NoneRequest {
  kind: 'none'
  reason: string
}

export type GeneralRequest = PiecesRequest | WedgesRequest | NoneRequest

/** 最多问几次：首次加两次带着原因的重选。 */
const MAX_CHOICES = 3
const MAX_CUTS = 3
const MAX_CELLS = 64
const MAX_PIECES = 12
/** 分块重排最多两级份数：场景脚本最多 6 幕，每级份数占「原图、重排」两幕。 */
const MAX_WEDGE_LEVELS = 2

export async function chooseDemonstration(ask: GeneralAsk, question: string, originalText: string = question): Promise<GeneralRequest> {
  let lastError = ''
  for (let tries = 0; tries < MAX_CHOICES; tries++) {
    const answer = await ask('router', { 题目: question, 孩子的原话: originalText, 上次错误: lastError })
    const checked = validateChoice(question, answer)
    if (checked.ok) {
      return checked.value
    }
    lastError = checked.reason
  }
  // 连续不合规就如实不做：宁可没有动画，也不能带着读错的条件去画。
  return { kind: 'none', reason: `读题几次都不合规：${lastError}` }
}

type Checked<T> = { ok: true; value: T } | { ok: false; reason: string }

export function validateChoice(question: string, answer: unknown): Checked<GeneralRequest> {
  if (!isRecord(answer)) {
    return { ok: false, reason: '要输出 {"kind":…,"params":{…}}' }
  }
  const params = isRecord(answer.params) ? answer.params : {}
  if (answer.kind === 'pieces') {
    return validatePieces(question, params)
  }
  if (answer.kind === 'wedges') {
    return validateWedges(question, params)
  }
  if (answer.kind === 'none') {
    const reason = readText(params.reason, 120)
    return reason ? { ok: true, value: { kind: 'none', reason } } : { ok: false, reason: '不做的话要在 params.reason 里说明原因' }
  }
  return { ok: false, reason: `不认识演示方式「${String(answer.kind)}」，只能从 pieces、wedges、none 里选` }
}

function validatePieces(question: string, params: Record<string, unknown>): Checked<PiecesRequest> {
  const source = readSize(params.source)
  const target = readSize(params.target)
  if (!source || !target) {
    return { ok: false, reason: '原纸和目标都要写成 [横的厘米数, 竖的厘米数]，都是 1 到 64 的整数' }
  }
  const mentioned = numbersIn(question)
  const groundless = [source.width, source.height, target.width, target.height].filter((value) => !mentioned.has(value))
  if (groundless.length > 0) {
    return { ok: false, reason: `尺寸 ${groundless.join('、')} 不在题目里。尺寸只能照题目原样读，不能推算或改动` }
  }
  // 数都出现过还不够：题目说「横 5 竖 4」，读成横 4 竖 5 也得拦下。
  for (const [name, size] of [['原纸', source], ['目标', target]] as const) {
    const mismatched = orientationMismatch(question, size)
    if (mismatched) {
      return { ok: false, reason: `${name}的横竖读反了：${mismatched}` }
    }
  }
  const cuts = readIndex(params.cuts)
  if (cuts === null || cuts < 0 || cuts > MAX_CUTS) {
    return { ok: false, reason: `cuts 是题目允许剪的刀数，0 到 ${MAX_CUTS} 的整数；题目没说就填 3` }
  }
  const saidCuts = mentionedCount(question, '刀')
  if (saidCuts !== null && saidCuts !== cuts) {
    return { ok: false, reason: `题目说的是剪 ${saidCuts} 刀，cuts 要填 ${saidCuts}` }
  }
  const rawPieces = params.pieces
  let pieces: number | null = null
  if (rawPieces !== null && rawPieces !== undefined) {
    const count = readIndex(rawPieces)
    if (count === null || count < 2 || count > MAX_PIECES) {
      return { ok: false, reason: 'pieces 是题目要求分成的块数；题目没说就填 null' }
    }
    pieces = count
  }
  const saidPieces = mentionedCount(question, '块')
  if (saidPieces !== null && saidPieces !== pieces) {
    return { ok: false, reason: `题目说的是分成 ${saidPieces} 块，pieces 要填 ${saidPieces}` }
  }
  return { ok: true, value: { kind: 'pieces', question, source, target, cuts, exactCuts: saidCuts !== null, pieces, equalPieces: /一样大|同样大|大小相同|等分/.test(question) } }
}

function validateWedges(question: string, params: Record<string, unknown>): Checked<WedgesRequest> {
  const shape = params.kind
  if (shape !== 'arc' && shape !== 'chord') {
    return { ok: false, reason: '图形类型只能是 arc（圆）或 chord（正多边形）' }
  }
  const counts = Array.isArray(params.counts) ? params.counts.map(readIndex) : []
  if (counts.length < 1 || counts.length > MAX_WEDGE_LEVELS || counts.some((count) => count === null || count < 4 || count > 96 || count % 2 !== 0)) {
    return { ok: false, reason: `份数须是 4 到 96 的偶数，最多 ${MAX_WEDGE_LEVELS} 级` }
  }
  const values = counts as number[]
  if (values.some((count, index) => index > 0 && count <= values[index - 1])) {
    return { ok: false, reason: '份数须一级比一级多' }
  }
  if (shape === 'arc' && values.length < 2) {
    return { ok: false, reason: '圆要两级份数，才能看出越分越细' }
  }
  if (shape === 'chord') {
    const edges = mentionedPolygonEdges(question)
    if (values.length !== 1) {
      return { ok: false, reason: '正多边形必须保持原边数：counts 只填它的边数' }
    }
    if (edges === null) {
      return { ok: false, reason: '题目里没有说正几边形，不能按正多边形分块；不是这类题就选 none' }
    }
    if (edges !== values[0]) {
      return { ok: false, reason: `题目说的是正 ${edges} 边形，counts 要填 [${edges}]` }
    }
  }
  const radius = readNumber(params.radius)
  if (params.radius !== null && params.radius !== undefined && (radius === null || radius <= 0 || radius > 1000)) {
    return { ok: false, reason: 'radius 是题目给出的半径（给的是直径就取一半）；题目没给就填 null' }
  }
  if (radius !== null) {
    // 题目说了「直径几」或「半径几」就以它为准；都没说才退到「这个数在题目里出现过」。
    const saidRadius = mentionedMeasure(question, '半径')
    const saidDiameter = mentionedMeasure(question, '直径')
    const expected = saidRadius !== null ? saidRadius : saidDiameter !== null ? saidDiameter / 2 : null
    if (expected !== null ? expected !== radius : !numbersIn(question).has(radius)) {
      return { ok: false, reason: `半径 ${radius} 在题目里找不到来历：${saidDiameter !== null ? `题目给的直径是 ${saidDiameter}，半径应是 ${saidDiameter / 2}` : '只能是题目给的半径'}` }
    }
  }
  return { ok: true, value: { kind: 'wedges', question, shape, counts: values, radius } }
}

function readSize(value: unknown): { width: number; height: number } | null {
  if (!Array.isArray(value) || value.length !== 2) {
    return null
  }
  const [width, height] = value.map(readIndex)
  if (width === null || height === null || width < 1 || height < 1 || width > MAX_CELLS || height > MAX_CELLS) {
    return null
  }
  return { width, height }
}
