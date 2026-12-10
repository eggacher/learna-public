/**
 * 分数（有理数）精确运算 + 表达式解析与求值（S23 步 3，移植研究代码 agent-frac.mjs，规则不变）。
 *
 * 为什么用分数不用浮点：坐标、长度、面积全程用分数，「拼出来的底正好等于 a + b」这类结论
 * 才能被程序确切核验，而不是比一个浮点近似。表达式既能在具体数值上求值，也能带着字母做等价判断。
 */

const gcdOf = (a: bigint, b: bigint): bigint => {
  let x = a < 0n ? -a : a
  let y = b < 0n ? -b : b
  while (y !== 0n) {
    ;[x, y] = [y, x % y]
  }
  return x || 1n
}

/** 把 JS 里的数或字面量变成分数；小数按十进制字面精确转换（0.1 就是 1/10）。 */
export function fr(value: Frac | bigint | number | string): Frac {
  if (value instanceof Frac) {
    return value
  }
  if (typeof value === 'bigint') {
    return new Frac(value, 1n)
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new Error('出现了无穷大或不是数')
    }
    return fr(String(value))
  }
  const text = value.trim()
  const match = /^([+-]?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(text)
  if (!match) {
    throw new Error(`「${text}」不是数`)
  }
  const decimals = match[3] ?? ''
  const exponent = Number(match[4] ?? 0)
  let numerator = BigInt(`${match[1]}${match[2]}${decimals}`)
  let denominator = 10n ** BigInt(decimals.length)
  if (exponent > 0) {
    numerator *= 10n ** BigInt(exponent)
  } else if (exponent < 0) {
    denominator *= 10n ** BigInt(-exponent)
  }
  return new Frac(numerator, denominator)
}

export class Frac {
  readonly n: bigint
  readonly d: bigint

  constructor(n: bigint, d: bigint = 1n) {
    if (d === 0n) {
      throw new Error('除以 0')
    }
    if (d < 0n) {
      n = -n
      d = -d
    }
    const g = gcdOf(n, d)
    this.n = n / g
    this.d = d / g
  }

  add(other: Frac): Frac {
    return new Frac(this.n * other.d + other.n * this.d, this.d * other.d)
  }

  sub(other: Frac): Frac {
    return new Frac(this.n * other.d - other.n * this.d, this.d * other.d)
  }

  mul(other: Frac): Frac {
    return new Frac(this.n * other.n, this.d * other.d)
  }

  div(other: Frac): Frac {
    if (other.n === 0n) {
      throw new Error('除以 0')
    }
    return new Frac(this.n * other.d, this.d * other.n)
  }

  neg(): Frac {
    return new Frac(-this.n, this.d)
  }

  eq(other: Frac): boolean {
    return this.n * other.d === other.n * this.d
  }

  toNumber(): number {
    return Number(this.n) / Number(this.d)
  }
}

/** 语法树：{t:'num',v} | {t:'var',name} | {t:'neg',a} | {t:'bin',op,a,b} | {t:'call',name,args} */
export type ExprNode =
  | { t: 'num'; v: Frac }
  | { t: 'var'; name: string }
  | { t: 'neg'; a: ExprNode }
  | { t: 'bin'; op: '+' | '-' | '*' | '/'; a: ExprNode; b: ExprNode }
  | { t: 'call'; name: string; args: ExprNode[] }

interface ParseState {
  tokens: Token[]
  at: number
}

/** 记号：数、变量名，或单个符号（加减乘除、乘方、括号、逗号）。判别字段 kind，符号在 symbol 里。 */
type Token = { kind: 'num'; v: Frac } | { kind: 'var'; name: string } | { kind: 'symbol'; symbol: string }

/** 把式子解析成语法树；读不下去就抛错（调用方按「不是式子」处理）。 */
export function parseExpr(text: Frac | number | string): ExprNode {
  if (typeof text === 'number') {
    return { t: 'num', v: fr(text) }
  }
  if (text instanceof Frac) {
    return { t: 'num', v: text }
  }
  if (!text.trim()) {
    throw new Error('表达式是空的')
  }
  const source = text.replaceAll('×', '*').replaceAll('÷', '/')
  const tokens: Token[] = []
  const pattern = /\s*(?:(\d+(?:\.\d+)?)|([A-Za-z_][A-Za-z0-9_]*)|(.))/gy
  let index = 0
  while (index < source.length) {
    if (/^\s*$/.test(source.slice(index))) {
      break
    }
    pattern.lastIndex = index
    const match = pattern.exec(source)
    if (!match) {
      throw new Error(`表达式「${text}」在第 ${index + 1} 个字符处读不下去`)
    }
    const [full, number, name, symbol] = match
    if (!number && !name && !'+-*/^(),'.includes(symbol)) {
      throw new Error(`表达式「${text}」里有不认识的符号「${symbol}」`)
    }
    tokens.push(number ? { kind: 'num', v: fr(number) } : name ? { kind: 'var', name } : { kind: 'symbol', symbol })
    index += full.length
  }
  const state: ParseState = { tokens, at: 0 }
  const tree = readSum(state)
  if (state.at !== tokens.length) {
    const extra = tokens[state.at]
    throw new Error(`表达式「${text}」多了一个「${extra.kind === 'symbol' ? extra.symbol : extra.kind}」`)
  }
  return tree
}

function readSum(state: ParseState): ExprNode {
  let node = readProduct(state)
  for (;;) {
    const token = state.tokens[state.at]
    if (token && token.kind === 'symbol' && (token.symbol === '+' || token.symbol === '-')) {
      state.at += 1
      node = { t: 'bin', op: token.symbol, a: node, b: readProduct(state) }
    } else {
      return node
    }
  }
}

function readProduct(state: ParseState): ExprNode {
  let node = readUnary(state)
  for (;;) {
    const token = state.tokens[state.at]
    if (token && token.kind === 'symbol' && (token.symbol === '*' || token.symbol === '/')) {
      state.at += 1
      node = { t: 'bin', op: token.symbol, a: node, b: readUnary(state) }
    } else if (token && (token.kind === 'num' || token.kind === 'var' || (token.kind === 'symbol' && token.symbol === '('))) {
      // 省略乘号：2a、2(a+b)、a b 都当乘法
      node = { t: 'bin', op: '*', a: node, b: readUnary(state) }
    } else {
      return node
    }
  }
}

function readUnary(state: ParseState): ExprNode {
  const token = state.tokens[state.at]
  if (token && token.kind === 'symbol' && token.symbol === '-') {
    state.at += 1
    return { t: 'neg', a: readUnary(state) }
  }
  if (token && token.kind === 'symbol' && token.symbol === '+') {
    state.at += 1
    return readUnary(state)
  }
  return readPower(state)
}

function readPower(state: ParseState): ExprNode {
  const base = readAtom(state)
  const token = state.tokens[state.at]
  if (token && token.kind === 'symbol' && token.symbol === '^') {
    state.at += 1
    return { t: 'call', name: 'pow', args: [base, readUnary(state)] }
  }
  return base
}

function readAtom(state: ParseState): ExprNode {
  const token = state.tokens[state.at]
  if (!token) {
    throw new Error('表达式提前结束了')
  }
  state.at += 1
  if (token.kind === 'num') {
    return { t: 'num', v: token.v }
  }
  if (token.kind === 'var') {
    const next = state.tokens[state.at]
    if (next && next.kind === 'symbol' && next.symbol === '(') {
      state.at += 1
      const args: ExprNode[] = []
      if (!atCloseParen(state)) {
        args.push(readSum(state))
        while (atComma(state)) {
          state.at += 1
          args.push(readSum(state))
        }
      }
      if (!atCloseParen(state)) {
        throw new Error(`函数 ${token.name}( 缺右括号`)
      }
      state.at += 1
      return { t: 'call', name: token.name, args }
    }
    return { t: 'var', name: token.name }
  }
  if (token.symbol === '(') {
    const inner = readSum(state)
    if (!atCloseParen(state)) {
      throw new Error('缺右括号')
    }
    state.at += 1
    return inner
  }
  throw new Error(`表达式里多了一个「${token.symbol}」`)
}

function atCloseParen(state: ParseState): boolean {
  const token = state.tokens[state.at]
  return Boolean(token && token.kind === 'symbol' && token.symbol === ')')
}

function atComma(state: ParseState): boolean {
  const token = state.tokens[state.at]
  return Boolean(token && token.kind === 'symbol' && token.symbol === ',')
}

/** 表达式求值用的函数表：乘方只支持非负整数次（r^2、r^3），这是中学公式里实际会出现的形式。 */
export type ExprFunctions = Record<string, (args: Frac[]) => Frac>

/** 在具体数值上求值。env：变量名 → 分数；functions：函数名 → 实现。 */
export function evalExpr(node: ExprNode, env: Record<string, Frac> = {}, functions: ExprFunctions = {}): Frac {
  switch (node.t) {
    case 'num':
      return node.v
    case 'var': {
      if (!(node.name in env)) {
        throw new Error(`用到了没有定义的量「${node.name}」`)
      }
      return env[node.name]
    }
    case 'neg':
      return evalExpr(node.a, env, functions).neg()
    case 'bin': {
      const left = evalExpr(node.a, env, functions)
      const right = evalExpr(node.b, env, functions)
      if (node.op === '+') return left.add(right)
      if (node.op === '-') return left.sub(right)
      if (node.op === '*') return left.mul(right)
      if (node.op === '/') return left.div(right)
      throw new Error(`不认识的运算「${node.op}」`)
    }
    case 'call': {
      const fn = functions[node.name]
      if (!fn) {
        throw new Error(`没有「${node.name}」这个算法`)
      }
      return fn(node.args.map((arg) => evalExpr(arg, env, functions)))
    }
  }
}
