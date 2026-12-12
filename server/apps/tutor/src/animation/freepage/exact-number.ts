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

/**
 * 算式和答案走同一个精确求值器。
 * S34 起算式里的数字不再要求来自题面（解法常要用到鸡 2 只脚、1 米 = 100 厘米这类常识数），
 * 防线改为「算式结果精确等于答案」，这里只留输入与计算规模的上限。
 */
export function evaluateExact(text: string): ExactNumber {
  const tree = parseBounded(text.normalize('NFKC'))
  let count = 0
  const visit = (node: ExprNode, depth: number): ExactNumber => {
    count += 1
    if (count > MAX_NODES || depth > MAX_DEPTH) {
      throw new Error('表达式超过复杂度上限')
    }
    if (node.t === 'num') {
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
    const power = visit(node.args[1], depth + 1)
    if (!isZero(power.pi) || power.rational.d !== 1n || power.rational.n < 0n || power.rational.n > 12n) {
      throw new Error('指数不受支持')
    }
    let result = { rational: fr(1), pi: fr(0) }
    for (let index = 0n; index < power.rational.n; index += 1n) {
      result = multiply(result, base)
    }
    return result
  }
  return visit(tree, 0)
}

export function equalExact(left: ExactNumber, right: ExactNumber): boolean {
  return left.rational.eq(right.rational) && left.pi.eq(right.pi)
}
