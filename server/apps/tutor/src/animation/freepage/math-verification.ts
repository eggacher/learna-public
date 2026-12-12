/**
 * 自由页乙档核对：最终算式要能精确算出模型给的答案。
 *
 * S34 起不再要求算式里的数字全部来自题面：很多题的解法本来就要用到题目没写的常识数
 * （鸡兔同笼的「鸡 2 只脚、兔 4 只脚」），按题面数字卡死会让这类题永远出不了动画。
 * 保留的防线是算式与答案的精确相等——答案必须是算出来的，不能凭感觉写一个数。
 */
import { equalExact, evaluateExact, type ExactNumber } from './exact-number'

export interface VerifiedFinal {
  resultId: string
  label: string
  value: ExactNumber
}

export type VerifiedFinals = { ok: true; values: VerifiedFinal[] } | { ok: false; reason: string }
export type PageMathVerdict = { ok: true } | { ok: false; issues: string[] }

/** 名称只做规范化和空白处理，不猜测同义词。 */
function normalizeLabel(label: string): string {
  return label.normalize('NFKC').replace(/\s+/g, '')
}

/** 同一条最终结论若额外带表达式，也必须与数值一致，不能藏相互冲突的说法。 */
function matchesOptionalExpression(entry: object, value: ExactNumber): boolean {
  if (!('expr' in entry) || entry.expr === undefined || entry.expr === null) {
    return true
  }
  if (typeof entry.expr !== 'string') {
    return false
  }
  try {
    return equalExact(evaluateExact(entry.expr), value)
  } catch {
    return false
  }
}

/** 解析独立解题的所有最终结果；缺任何一个算式或数值都按不通过处理。 */
export function verifySolvedMath(solved: unknown): VerifiedFinals {
  if (!solved || typeof solved !== 'object' || !('results' in solved) || !Array.isArray(solved.results)) {
    return { ok: false, reason: '独立解题没有结果' }
  }
  const finals: unknown[] = solved.results.filter((entry: unknown) =>
    entry !== null && typeof entry === 'object' && 'final' in entry && entry.final === true,
  )
  if (finals.length === 0 || finals.length > 16) {
    return { ok: false, reason: '最终结果缺失或数量超过上限' }
  }
  const values: VerifiedFinal[] = []
  const labels = new Set<string>()
  for (const entry of finals) {
    if (!entry || typeof entry !== 'object' || !('formula' in entry) || typeof entry.formula !== 'string' || !('value' in entry) || typeof entry.value !== 'string' || !('label' in entry) || typeof entry.label !== 'string') {
      return { ok: false, reason: '最终结果缺少名称、算式或数值' }
    }
    const label = entry.label.trim()
    const normalizedLabel = normalizeLabel(label)
    if (!normalizedLabel || label.length > 80 || labels.has(normalizedLabel)) {
      return { ok: false, reason: '最终结果名称为空、过长或重复' }
    }
    labels.add(normalizedLabel)
    try {
      const calculated = evaluateExact(entry.formula)
      const claimed = evaluateExact(entry.value)
      if (!equalExact(calculated, claimed) || !matchesOptionalExpression(entry, calculated)) {
        return { ok: false, reason: '算式结果与独立答案不一致' }
      }
      // 由程序生成编号；不传 value/formula 字段，但模型生成的名称仍可能间接泄露信息。
      values.push({ resultId: `result-${values.length + 1}`, label, value: calculated })
    } catch {
      return { ok: false, reason: '最终算式或数值无法安全复算' }
    }
  }
  return { ok: true, values }
}

/** 页面按程序编号、名称和精确数值逐项核对；失败反馈不泄露正确数值。 */
export function verifyPageMath(facts: unknown, values: VerifiedFinal[]): PageMathVerdict {
  if (!facts || typeof facts !== 'object' || !('results' in facts) || !Array.isArray(facts.results)) {
    return { ok: false, issues: ['页面没有可核对的最终结果'] }
  }
  const finals: unknown[] = facts.results.filter((entry: unknown) =>
    entry !== null && typeof entry === 'object' && 'final' in entry && entry.final === true,
  )
  const remaining = new Map(values.map((entry) => [entry.resultId, entry]))
  const issues: string[] = []
  for (const entry of facts.results) {
    if (!entry || typeof entry !== 'object' || ('final' in entry && entry.final === true)) {
      continue
    }
    const sameLabel = 'label' in entry && typeof entry.label === 'string'
      ? values.find((reference) => normalizeLabel(reference.label) === normalizeLabel(entry.label))
      : undefined
    if (sameLabel) {
      issues.push(`最终结果「${sameLabel.label}」出现未标 final 的同名结论`)
    }
    if ('resultId' in entry && entry.resultId !== undefined && entry.resultId !== null) {
      issues.push('带 resultId 的结果必须标 final')
    }
  }
  for (const entry of finals) {
    if (!entry || typeof entry !== 'object' || !('resultId' in entry) || typeof entry.resultId !== 'string') {
      issues.push('页面有最终结果缺少 resultId')
      continue
    }
    const reference = remaining.get(entry.resultId)
    if (!reference) {
      issues.push(`最终结果编号 ${entry.resultId.slice(0, 32)} 未知或重复`)
      continue
    }
    remaining.delete(entry.resultId)
    if (!('label' in entry) || typeof entry.label !== 'string' || normalizeLabel(entry.label) !== normalizeLabel(reference.label)) {
      issues.push(`最终结果 ${reference.resultId} 的名称应为「${reference.label}」`)
      continue
    }
    if (!('value' in entry) || typeof entry.value !== 'string') {
      issues.push(`最终结果 ${reference.resultId}「${reference.label}」缺少数值`)
      continue
    }
    try {
      const number = evaluateExact(entry.value)
      if (!matchesOptionalExpression(entry, number) || !equalExact(reference.value, number)) {
        issues.push(`最终结果 ${reference.resultId}「${reference.label}」与程序复算不一致`)
      }
    } catch {
      issues.push(`最终结果 ${reference.resultId}「${reference.label}」无法精确核对`)
    }
  }
  for (const reference of remaining.values()) {
    issues.push(`缺少最终结果 ${reference.resultId}「${reference.label}」，请标 final`)
  }
  return issues.length === 0 ? { ok: true } : { ok: false, issues }
}
