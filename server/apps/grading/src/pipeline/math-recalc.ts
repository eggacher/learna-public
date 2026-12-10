/**
 * 数学客观题复算兜底：纯有理数运算，不依赖模型。
 *
 * 只在「题目里有一个可求值的算式」且「孩子作答能解析成数」时给出结论，
 * 其余情况一律返回 null（不表态），由视觉判定自行负责。
 * 用 BigInt 分数做精确比较，避免 0.1+0.2 这类浮点假错误。
 */

interface Rational {
  n: bigint
  d: bigint
}

function gcd(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a
  let y = b < 0n ? -b : b
  while (y) [x, y] = [y, x % y]
  return x || 1n
}

function rational(n: bigint, d: bigint): Rational {
  if (d === 0n) throw new Error('DIVIDE_BY_ZERO')
  const sign = d < 0n ? -1n : 1n
  const g = gcd(n, d)
  return { n: (n * sign) / g, d: (d * sign) / g }
}

const add = (a: Rational, b: Rational): Rational => rational(a.n * b.d + b.n * a.d, a.d * b.d)
const sub = (a: Rational, b: Rational): Rational => rational(a.n * b.d - b.n * a.d, a.d * b.d)
const mul = (a: Rational, b: Rational): Rational => rational(a.n * b.n, a.d * b.d)
const div = (a: Rational, b: Rational): Rational => rational(a.n * b.d, a.d * b.n)
const neg = (a: Rational): Rational => rational(-a.n, a.d)
const equals = (a: Rational, b: Rational): boolean => a.n === b.n && a.d === b.d

/** 把「整数 / 小数 / 带分数 / 分数」解析成有理数；无法解析返回 null。 */
export function parseRational(raw: string): Rational | null {
  const text = raw.trim().replace(/[，,]/g, '.')
  if (!text) return null
  // 带分数：2 1/3
  const mixed = /^(-?\d+)\s+(\d+)\/(\d+)$/.exec(text)
  if (mixed) {
    const whole = BigInt(mixed[1]!)
    const num = BigInt(mixed[2]!)
    const den = BigInt(mixed[3]!)
    if (den === 0n) return null
    const sign = whole < 0n ? -1n : 1n
    return rational(whole * den + sign * num, den)
  }
  const fraction = /^(-?\d+)\/(\d+)$/.exec(text)
  if (fraction) {
    const den = BigInt(fraction[2]!)
    if (den === 0n) return null
    return rational(BigInt(fraction[1]!), den)
  }
  const decimal = /^(-?)(\d*)(?:\.(\d+))?$/.exec(text)
  if (decimal && (decimal[2] || decimal[3])) {
    const sign = decimal[1] === '-' ? -1n : 1n
    const intPart = decimal[2] || '0'
    const fracPart = decimal[3] ?? ''
    const den = 10n ** BigInt(fracPart.length)
    return rational(sign * BigInt(`${intPart}${fracPart}` || '0'), den)
  }
  return null
}

/** 极简算术求值：+ - * / × ÷、括号与一元正负号；仅用于客观题算式。 */
export function evaluateExpression(raw: string): Rational | null {
  const tokens = raw
    .replace(/[×✕✖]/g, '*')
    .replace(/÷/g, '/')
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .replace(/\s+/g, '')
  if (!tokens) return null

  let index = 0
  const peek = (): string => tokens[index] ?? ''

  const parseAtom = (): Rational => {
    if (peek() === '(') {
      index += 1
      const value = parseSum()
      if (peek() !== ')') throw new Error('PARSE_FAILED')
      index += 1
      return value
    }
    const start = index
    while (index < tokens.length && /[0-9.]/.test(tokens[index]!)) index += 1
    if (start === index) throw new Error('PARSE_FAILED')
    const value = parseRational(tokens.slice(start, index))
    if (!value) throw new Error('PARSE_FAILED')
    return value
  }

  const parseUnary = (): Rational => {
    const ch = peek()
    if (ch === '-') {
      index += 1
      return neg(parseUnary())
    }
    if (ch === '+') {
      index += 1
      return parseUnary()
    }
    return parseAtom()
  }

  const parseProduct = (): Rational => {
    let left = parseUnary()
    for (;;) {
      const ch = peek()
      if (ch !== '*' && ch !== '/') return left
      index += 1
      const right = parseUnary()
      left = ch === '*' ? mul(left, right) : div(left, right)
    }
  }

  const parseSum = (): Rational => {
    let left = parseProduct()
    for (;;) {
      const ch = peek()
      if (ch !== '+' && ch !== '-') return left
      index += 1
      const right = parseProduct()
      left = ch === '+' ? add(left, right) : sub(left, right)
    }
  }

  try {
    const result = parseSum()
    return index === tokens.length ? result : null
  } catch {
    return null
  }
}

export type RecalcVerdict = 'CORRECT' | 'WRONG' | null

/** 从自然语言题干里抽出算式片段（数字与运算符的组合）。 */
export function extractExpression(text: string): string | null {
  const cleaned = text
    .replace(/[×✕✖]/g, '*')
    .replace(/÷/g, '/')
    .replace(/（/g, '(')
    .replace(/）/g, ')')
  const matches = cleaned.match(/-?\(?\s*\d[\d.\s()*/+-]*/g) ?? []
  for (const match of matches) {
    const expression = match.replace(/\s+/g, '')
    // 至少要有一次运算，否则「345」这种纯数字题不该走复算。
    if (/[+*/-]/.test(expression.slice(1))) return expression
  }
  return null
}

/**
 * 剥掉模型转写里的 LaTeX 包装（`$39550\div350=$` → `39550÷350=`），
 * 让复算器能直接读小题题干与作答行；只剥包装与运算符命令，
 * \frac 等未支持语法原样保留，会被 recalcVerdict 的护栏挡下，不会误判。
 */
export function stripLatexWrapper(text: string): string {
  return text
    .replace(/\\div(?![a-zA-Z])/g, '÷')
    .replace(/\\times(?![a-zA-Z])/g, '×')
    .replace(/\$/g, '')
}

/**
 * 小题级复算（ADR-0002）：对 explanationItems 逐项的题干算式×作答行复算。
 * 与整题级 recalcVerdict 同一护栏：解析不出、带分数、含 \frac 一律不表态。
 */
export function recalcItemVerdict(item: { question: string; studentLine: string }): RecalcVerdict {
  return recalcVerdict(stripLatexWrapper(item.question), stripLatexWrapper(item.studentLine))
}

/**
 * 复算判定：题目算式求值与孩子作答比对。
 * 只要有一边解析不出数就返回 null，交给视觉判定，绝不猜测。
 */
export function recalcVerdict(question: string, studentAnswer: string): RecalcVerdict {
  // 带空格的「15. 25+18」可能是题号，也可能是识别不稳的小数；不能拼接后误判。
  if (/^\s*\d+[.．]\s+\d/.test(question)) {
    return null
  }
  // 带分数和 LaTeX 尚未被此求值器支持，不能只截取其中一段算式覆盖模型判定。
  if (/又|\\(?:frac|sqrt)|\$/.test(question)) {
    return null
  }
  const student = parseRational(studentAnswer)
  if (!student) return null

  // 先试等号左边（「3/4 + 1/4 = ▢」这类填空），再退化成整句抽取算式。
  const candidates = [question.split(/[=＝]/)[0] ?? question, question]
  for (const candidate of candidates) {
    const expression = extractExpression(candidate)
    if (!expression) continue
    const expected = evaluateExpression(expression)
    if (!expected) continue
    return equals(expected, student) ? 'CORRECT' : 'WRONG'
  }
  return null
}
