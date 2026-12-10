/**
 * 讲解动画的数学核与断言求值器（S18 拍板 #6）：纯函数、零 IO、零 DOM。
 *
 * 为什么收得这么紧：LLM 永远不自己算数，只编排——几何/代数全部落在这里，
 * 打样验证过的「全参数域扫描」就是这个文件的单测口径。画错图的动画比不讲更糟，
 * 这道门是整条生成链路的正确性红线。
 */
import type { SceneAssertion, SceneExpr } from '@learna/contracts'

// --- 基础几何 ---

export interface Point {
  x: number
  y: number
}

export function dist(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

/** 两点中点（连线段与标签的公共锚点）。 */
export function midpoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
}

/** 关于水平线 y = axisY 的对称点（将军饮马的河是对称轴）。 */
export function reflectAcrossHorizontal(p: Point, axisY: number): Point {
  return { x: p.x, y: 2 * axisY - p.y }
}

/**
 * 线段 a→b 与水平线 y = axisY 的交点；不相交（含端点恰在轴上的退化情形按参数化 t∈[0,1] 判）返回 null。
 * 将军饮马里即「连线 A′B 与河的交点 = 最佳饮水点 P*」。
 */
export function intersectWithHorizontalLine(a: Point, b: Point, axisY: number): Point | null {
  const dy = b.y - a.y
  if (Math.abs(dy) < 1e-12) return null
  const t = (axisY - a.y) / dy
  if (t < 0 || t > 1) return null
  return { x: a.x + t * (b.x - a.x), y: axisY }
}

// --- 代数核 ---

export type KernelResult<T> = { ok: true; value: T } | { ok: false; reason: string }

/**
 * 鸡兔同笼假设法（打样 planOf 的核）：全假设鸡 → 差 → 换回兔。
 * 参数域：整数头数 ≥1；脚数非负偶数且 2×头 ≤ 脚 ≤ 4×头；域外一律拒绝，不出近似解。
 */
export function solveChickenRabbit(heads: number, legs: number): KernelResult<{ chickens: number; rabbits: number }> {
  if (!Number.isInteger(heads) || heads < 1) return { ok: false, reason: 'HEADS_NOT_POSITIVE_INT' }
  if (!Number.isInteger(legs) || legs < 0) return { ok: false, reason: 'LEGS_NOT_NONNEGATIVE_INT' }
  if (legs % 2 !== 0) return { ok: false, reason: 'LEGS_ODD' }
  const assume = heads * 2
  const deficit = legs - assume
  if (deficit < 0) return { ok: false, reason: 'LEGS_BELOW_ALL_CHICKEN' }
  if (legs > heads * 4) return { ok: false, reason: 'LEGS_ABOVE_ALL_RABBIT' }
  const rabbits = deficit / 2
  const chickens = heads - rabbits
  return { ok: true, value: { chickens, rabbits } }
}

/** 一元一次方程 a·x + b = c；a=0 无解/无穷解不硬算，返回可读理由。 */
export function solveLinearEquation(a: number, b: number, c: number): KernelResult<number> {
  if (!Number.isFinite(a) || !Number.isFinite(b) || !Number.isFinite(c)) {
    return { ok: false, reason: 'COEFF_NOT_FINITE' }
  }
  if (Math.abs(a) < 1e-12) {
    return { ok: false, reason: 'A_IS_ZERO' }
  }
  return { ok: true, value: (c - b) / a }
}

/**
 * 和积问题：两自然数和为 sum 积为 product 的整数解。
 * 自动向内探到 √product，无整数解（或负数解）拒绝——自动道的代数题落在这里。
 */
export function integerPairsSumProduct(sum: number, product: number): KernelResult<{ a: number; b: number }> {
  if (!Number.isInteger(sum) || sum < 2) return { ok: false, reason: 'SUM_NOT_INT_GE2' }
  if (!Number.isInteger(product) || product < 0) return { ok: false, reason: 'PRODUCT_NOT_NONNEG_INT' }
  const limit = Math.floor(Math.sqrt(product))
  for (let a = 0; a <= limit; a++) {
    if (product % a !== 0) continue
    const b = sum - a
    if (b >= a && a * b === product) return { ok: true, value: { a, b } }
  }
  return { ok: false, reason: 'NO_INTEGER_PAIR' }
}

/** 将军饮马核：对称 A′ → 连 A′B → 取与河的交点 → 最短路程 = |A′B|。 */
export function optimalWateringPoint(a: Point, b: Point, axisY: number): KernelResult<{ best: Point; minLength: number }> {
  if (a.y >= axisY || b.y >= axisY) return { ok: false, reason: 'ENDPOINTS_NOT_ON_ONE_SIDE' }
  const a1 = reflectAcrossHorizontal(a, axisY)
  const best = intersectWithHorizontalLine(a1, b, axisY)
  if (!best) return { ok: false, reason: 'NO_INTERSECTION' }
  return { ok: true, value: { best, minLength: dist(a1, b) } }
}

// --- 断言求值 ---

/** 断言操作数解析：题面参数与场景状态变量（setVar 维护）都从这里取；取不到即断言失败。 */
export interface ExprResolver {
  param(name: string): number | undefined
  state(name: string): number | undefined
}

export function evaluateExpr(expr: SceneExpr, resolver: ExprResolver): number | undefined {
  if (expr.kind === 'const') return expr.value
  return expr.kind === 'param' ? resolver.param(expr.name) : resolver.state(expr.name)
}

/** 全部通过返回 null；任一失败返回解释（谁、为什么），Verifer 与引擎共用同一口径。 */
export function evaluateAssertion(assertion: SceneAssertion, resolver: ExprResolver): string | null {
  if (assertion.kind === 'integer') {
    const value = evaluateExpr(assertion.actual, resolver)
    if (value === undefined || !Number.isInteger(value)) {
      return `${assertion.label}: 期望整数，实际 ${value ?? '未知'}`
    }
    return null
  }
  const actual = evaluateExpr(assertion.actual, resolver)
  if (actual === undefined) return `${assertion.label}: 操作数未定义`
  if (assertion.kind === 'equals') {
    const expected = evaluateExpr(assertion.expected, resolver)
    if (expected === undefined) return `${assertion.label}: 期望值未定义`
    // 数值来自模型输出与浮点几何，容差必须远小于展示精度（0.5 步长）但吸收浮点噪声
    if (Math.abs(actual - expected) > 1e-9) {
      return `${assertion.label}: 期望 ${expected}，实际 ${actual}`
    }
    return null
  }
  if (actual < assertion.min || actual > assertion.max) {
    return `${assertion.label}: 期望在 [${assertion.min}, ${assertion.max}]，实际 ${actual}`
  }
  return null
}
