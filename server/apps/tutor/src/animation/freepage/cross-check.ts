/**
 * 交叉核对（S23 步 3，移植研究代码 gen-cross.mjs，规则不变）：把动画声称的结论和独立解题的结果按数学含义比。
 *
 * 只比标了 final 的最终答案。以独立解题为准：它列出的每个最终答案，都要能在动画的结论里找到同一个数或式子。
 * 动画多报的最终答案和中间量对不上，都只记录、不算冲突——这些是标注口径的差别，不是算错，
 * 为这个退回重写是白花钱（研究开发题上实际发生过）。有一方没标 final 时退回比全部结果。
 *
 * 这不是证明——两个人错成一样的可能是有的。影子阶段的答案钥匙（步 7）负责量它到底管不管用。
 */
import { coveredByResults, sameResult } from './values'

export interface CrossCheckVerdict {
  verdict: 'AGREE' | 'DISAGREE' | 'UNKNOWN'
  /** UNKNOWN：为什么比不了。 */
  reason?: string
  /** DISAGREE：独立解题有、动画里找不到的条目（给模型改用的原话）。 */
  unmatched: string[]
  /** AGREE 时顺带记录：独立解题有、但不在比对范围内的（中间量），只在动画里也没提时记下。 */
  unlisted: string[]
  /** AGREE 时顺带记录：动画多报的最终答案。 */
  extraFinals: string[]
}

const entriesOf = (list: unknown): Record<string, unknown>[] =>
  (Array.isArray(list) ? list : []).filter(
    (entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === 'object' && ((entry as Record<string, unknown>).value !== undefined || (entry as Record<string, unknown>).expr !== undefined),
  )

const textOf = (entry: Record<string, unknown>): string => `${entry.label ? `${String(entry.label)} ` : ''}${String(entry.value ?? entry.expr)}`

/** 该拿来比的那一部分：标了 final 就只比 final，没标就比全部。 */
const comparedPart = (entries: Record<string, unknown>[], others: Record<string, unknown>[]): Record<string, unknown>[] => {
  const finals = entries.filter((entry) => entry.final === true)
  const otherFinals = others.filter((entry) => entry.final === true)
  return finals.length > 0 && otherFinals.length > 0 ? finals : entries
}

/** 返回 AGREE / DISAGREE（列出对不上的是哪些）/ UNKNOWN（独立解题这边给不出可比的结果）。 */
export function compareWithSolver(facts: unknown, solved: unknown): CrossCheckVerdict {
  if (!solved || typeof solved !== 'object' || Array.isArray(solved)) {
    return { verdict: 'UNKNOWN', reason: '独立求解没有返回可用的结果', unmatched: [], unlisted: [], extraFinals: [] }
  }
  const solvedRecord = solved as Record<string, unknown>
  if (solvedRecord.answerable === false) {
    return { verdict: 'UNKNOWN', reason: `独立求解认为这道题算不了：${solvedRecord.reason ?? '（没说原因）'}`, unmatched: [], unlisted: [], extraFinals: [] }
  }
  const solvedResults = entriesOf(solvedRecord.results)
  if (solvedResults.length === 0) {
    return { verdict: 'UNKNOWN', reason: '独立求解没有列出任何结果', unmatched: [], unlisted: [], extraFinals: [] }
  }
  const factsRecord = (facts ?? {}) as Record<string, unknown>
  const claimed = entriesOf(factsRecord.results)
  const toCheck = comparedPart(solvedResults, claimed)
  // 独立解题是基准：它列出的每个最终答案，动画里都得有。
  const unmatched = toCheck.filter((result) => !coveredByResults(result, claimed))
  if (unmatched.length > 0) {
    return { verdict: 'DISAGREE', unmatched: unmatched.map((result) => `独立解题得到 ${textOf(result)}，动画里找不到`), unlisted: [], extraFinals: [] }
  }
  const claimedToCheck = comparedPart(claimed, solvedResults)
  const extraFinals = claimedToCheck.filter((claim) => !solvedResults.some((result) => sameResult(result, claim))).map(textOf)
  const unlisted = solvedResults.filter((result) => !toCheck.includes(result) && !claimed.some((claim) => sameResult(claim, result))).map(textOf)
  return { verdict: 'AGREE', unmatched: [], unlisted, extraFinals }
}
