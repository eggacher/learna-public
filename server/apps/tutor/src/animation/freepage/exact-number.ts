/** 乙档的精确数值：只支持有理数与 a+bπ，限制输入与计算规模。 */
import { fr, parseExpr, type ExprNode, type Frac } from './frac'

export interface ExactNumber {
  rational: Frac
  pi: Frac
}

const MAX_TEXT_LENGTH = 128
const MAX_DIGITS = 16
const MAX_NODES = 64
const MAX_DEPTH = 32
const MAX_BITS = 512

function checked(value: ExactNumber): ExactNumber {
  for (const part of [value.rational.n, value.rational.d, value.pi.n, value.pi.d]) {
    if (part.toString(2).length > MAX_BITS) {
      throw new Error('计算结果超过规模上限')
    }
  }
  return value
}

function isZero(value: Frac): boolean {
  return value.n === 0n
}

function add(left: ExactNumber, right: ExactNumber): ExactNumber {
  return checked({ rational: left.rational.add(right.rational), pi: left.pi.add(right.pi) })
}

function negate(value: ExactNumber): ExactNumber {
  return { rational: value.rational.neg(), pi: value.pi.neg() }
}

function multiply(left: ExactNumber, right: ExactNumber): ExactNumber {
  if (!isZero(left.pi) && !isZero(right.pi)) {
    throw new Error('不支持 π 的高次项')
  }
  return checked({
    rational: left.rational.mul(right.rational),
    pi: left.rational.mul(right.pi).add(left.pi.mul(right.rational)),
  })
}

function divide(left: ExactNumber, right: ExactNumber): ExactNumber {
  if (!isZero(right.pi)) {
    throw new Error('不支持以含 π 的式子作除数')
  }
  return checked({ rational: left.rational.div(right.rational), pi: left.pi.div(right.rational) })
}

/** 解析前拒绝过长字面量，防止分数解析产生过大的 BigInt。 */
function parseBounded(text: string): ExprNode {
  const source = text.trim().replace(/π/g, 'pi').replace(/×/g, '*').replace(/÷/g, '/')
  if (!source || source.length > MAX_TEXT_LENGTH || !/^[\dA-Za-z_+\-*/^().\s]+$/.test(source)) {
    throw new Error('表达式为空、过长或含不支持的符号')
  }
  if ([...source.matchAll(/\d+(?:\.\d+)?/g)].some((match) => match[0].replace('.', '').length > MAX_DIGITS)) {
    throw new Error('数字字面量超过长度上限')
  }
  return parseExpr(source)
}

/** 每个字面数字都与题面完整数字按分数值匹配，不能靠子串。 */
export function numbersInProblem(problem: string): Frac[] {
  const source = problem.normalize('NFKC')
  if (source.length > 20_000) {
    return []
  }
  const values = [...source.matchAll(/(?<![\d.])\d+(?:\.\d+)?(?![\d.])/g)]
    .filter((match) => match[0].replace('.', '').length <= MAX_DIGITS)
    .map((match) => fr(match[0]))
  // 题面分数与小数按同一数值匹配，同时保留分子和分母供表达式使用。
  for (const match of source.matchAll(/(?<![\d.])(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)(?![\d.])/g)) {
    if (match[1].replace('.', '').length > MAX_DIGITS || match[2].replace('.', '').length > MAX_DIGITS) {
      continue
    }
    const denominator = fr(match[2])
    if (!isZero(denominator)) {
      values.push(fr(match[1]).div(denominator))
    }
  }
  return values
}

/** 算式和答案走同一个精确求值器；仅算式需要核对数字来源。 */
export function evaluateExact(text: string, permittedNumbers?: Frac[]): ExactNumber {
  const tree = parseBounded(text.normalize('NFKC'))
  let count = 0
  let hasProblemNumber = false
  const visit = (node: ExprNode, depth: number, exponent = false): ExactNumber => {
    count += 1
    if (count > MAX_NODES || depth > MAX_DEPTH) {
      throw new Error('表达式超过复杂度上限')
    }
    if (node.t === 'num') {
      const allowedExponent = exponent && (node.v.eq(fr(2)) || node.v.eq(fr(3)))
      const matchesProblem = permittedNumbers?.some((value) => value.eq(node.v)) ?? false
      if (permittedNumbers && !allowedExponent && !matchesProblem) {
        throw new Error('算式含题面外数字')
      }
      if (matchesProblem && !exponent) {
        hasProblemNumber = true
      }
      return { rational: node.v, pi: fr(0) }
    }
    if (node.t === 'var') {
      if (node.name !== 'pi') {
        throw new Error('不支持变量')
      }
      return { rational: fr(0), pi: fr(1) }
    }
    if (node.t === 'neg') {
      return negate(visit(node.a, depth + 1))
    }
    if (node.t === 'bin') {
      const left = visit(node.a, depth + 1)
      const right = visit(node.b, depth + 1)
      if (node.op === '+') {
        return add(left, right)
      }
      if (node.op === '-') {
        return add(left, negate(right))
      }
      if (node.op === '*') {
        return multiply(left, right)
      }
      return divide(left, right)
    }
    if (node.name !== 'pow' || node.args.length !== 2 || node.args[1].t !== 'num') {
      throw new Error('仅支持字面量指数')
    }
    const base = visit(node.args[0], depth + 1)
    const power = visit(node.args[1], depth + 1, true)
    if (!isZero(power.pi) || power.rational.d !== 1n || power.rational.n < 0n || power.rational.n > 12n) {
      throw new Error('指数不受支持')
    }
    let result = { rational: fr(1), pi: fr(0) }
    for (let index = 0n; index < power.rational.n; index += 1n) {
      result = multiply(result, base)
    }
    return result
  }
  const result = visit(tree, 0)
  if (permittedNumbers && !hasProblemNumber) {
    throw new Error('算式没有使用题面数字')
  }
  return result
}

export function equalExact(left: ExactNumber, right: ExactNumber): boolean {
  return left.rational.eq(right.rational) && left.pi.eq(right.pi)
}
