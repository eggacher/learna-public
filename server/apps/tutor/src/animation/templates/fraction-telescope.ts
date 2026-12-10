/** 分数裂项模板：严格识别连续相邻分母，由纯算核生成可验证的逐幕图形。 */
import type { SceneFigure, SceneScript, SceneStage } from '@learna/contracts'

export const FRACTION_TELESCOPE_MODEL = 'fraction-telescope'

export interface FractionTelescopeParams {
  start: number
  end: number
}

/** 只接受 1/(n×(n+1)) 的连续加和；不理解的题宁可不命中。 */
export function extractFractionTelescopeParams(text: string): FractionTelescopeParams | null {
  const normalized = text.replace(/（/g, '(').replace(/）/g, ')')
  const pattern = /1\s*\/\s*\(\s*(\d+)\s*[×*]\s*(\d+)\s*\)/g
  const matches = [...normalized.matchAll(pattern)]
  if (matches.length < 2) {
    return null
  }
  const terms = matches.map((match) => ({ numerator: Number(match[1]), next: Number(match[2]) }))
  if (terms.some((term) => !Number.isSafeInteger(term.numerator) || term.numerator < 1 || term.next !== term.numerator + 1)) {
    return null
  }
  const first = matches[0]
  const last = matches[matches.length - 1]
  const prefix = normalized.slice(0, first.index)
  const suffix = normalized.slice(last.index! + last[0].length)
  // 相邻算式外仍有运算符时，说明只解析了原题的一部分，不能拿部分题目生成卡。
  if (
    /[+−\-×*/÷]\s*\(*\s*$/.test(prefix) ||
    /^\s*\)*\s*[+−\-×*/÷]/.test(suffix) ||
    /(?:加上|减去|乘以|除以)\s*\d/.test(prefix + suffix) ||
    /\d+\s*[/×*÷]\s*\d+/.test(prefix + suffix)
  ) {
    return null
  }
  for (let index = 1; index < terms.length; index += 1) {
    const previous = matches[index - 1]
    const current = matches[index]
    const separator = normalized.slice(previous.index! + previous[0].length, current.index)
    if (!/^\s*\+\s*(?:(?:…|\.{2,}|·{2,})\s*\+\s*)?$/.test(separator)) {
      return null
    }
    const gap = terms[index].numerator - terms[index - 1].numerator
    const hasEllipsis = /…|\.{2,}|·{2,}/.test(separator)
    if (gap < 1 || (gap !== 1 && !hasEllipsis)) {
      return null
    }
  }
  const start = terms[0].numerator
  const end = terms[terms.length - 1].numerator
  // 限制整数范围，保证乘积精确并让分步画面保持可读。
  if (end > 99 || start >= end) {
    return null
  }
  return { start, end }
}

/** 欧几里得算法：最终分数必须由算核约分，不能靠模型口算。 */
function greatestCommonDivisor(left: number, right: number): number {
  while (right !== 0) {
    const remainder = left % right
    left = right
    right = remainder
  }
  return left
}

/** 用固定布局表达第一项、末项与相消；每一步均有真实可绘制的标签。 */
export function buildFractionTelescopeScript(
  params: FractionTelescopeParams,
  problemText: string,
  fingerprint: string,
): SceneScript {
  const { start, end } = params
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || start >= end || end > 99) {
    throw new Error('FRACTION_TELESCOPE_PARAMS_INVALID')
  }
  const rawNumerator = end + 1 - start
  const rawDenominator = start * (end + 1)
  const divisor = greatestCommonDivisor(rawNumerator, rawDenominator)
  const numerator = rawNumerator / divisor
  const denominator = rawDenominator / divisor
  const original = `1/(${start}×${start + 1}) + … + 1/(${end}×${end + 1})`
  const figures: SceneFigure[] = [
    { id: 'original', kind: 'label', x: 200, y: 45, text: original },
    { id: 'first', kind: 'label', x: 200, y: 100, text: `第一项：1/${start} − 1/${start + 1}` },
    { id: 'last', kind: 'label', x: 200, y: 150, text: `最后一项：1/${end} − 1/${end + 1}` },
    { id: 'middle', kind: 'label', x: 200, y: 200, text: `中间项：−1/${start + 1} 与 +1/${start + 1} 等` },
    { id: 'cancel', kind: 'segment', x1: 55, y1: 195, x2: 345, y2: 195, dashed: true },
    { id: 'result', kind: 'label', x: 200, y: 260, text: `相消后：1/${start} − 1/${end + 1} = ${numerator}/${denominator}` },
  ]
  const stages: SceneStage[] = [
    { id: 's0-original', narration: '先看原式。每一项的分母都是两个相邻整数相乘。', commands: [
      { op: 'hide', target: 'first' }, { op: 'hide', target: 'last' }, { op: 'hide', target: 'middle' },
      { op: 'hide', target: 'cancel' }, { op: 'hide', target: 'result' },
    ], asserts: [] },
    { id: 's1-first', narration: `先拆第一项：它等于 ${start} 分之一减去 ${start + 1} 分之一。`, commands: [
      { op: 'show', target: 'first' },
    ], asserts: [] },
    { id: 's2-last', narration: `每一项都这样拆。最后一项是 ${end} 分之一减去 ${end + 1} 分之一。`, commands: [
      { op: 'show', target: 'last' }, { op: 'show', target: 'middle' },
    ], asserts: [] },
    { id: 's3-cancel', narration: `相邻的正负分数互相抵消，只剩头尾。结果是 ${denominator} 分之 ${numerator}。`, commands: [
      { op: 'show', target: 'cancel' }, { op: 'show', target: 'result' },
      { op: 'setVar', name: 'numerator', value: numerator },
      { op: 'setVar', name: 'denominator', value: denominator },
    ], asserts: [
      { kind: 'equals', actual: { kind: 'state', name: 'numerator' }, expected: { kind: 'const', value: numerator }, label: '约分后的分子' },
      { kind: 'equals', actual: { kind: 'state', name: 'denominator' }, expected: { kind: 'const', value: denominator }, label: '约分后的分母' },
    ] },
  ]
  return {
    version: 1,
    meta: { model: FRACTION_TELESCOPE_MODEL, fingerprint, title: '分数裂项 · 动画讲解', problemText },
    params: { start, end },
    figures,
    stages,
    interactions: [],
  }
}
