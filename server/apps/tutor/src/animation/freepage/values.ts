/**
 * 数值的等价判断与题面读数（S23 步 3，移植研究代码 gen-values.mjs，规则不变）：
 * 不比字符串，比数学含义。84 与 84.0、17.5 与 35/2、16π 与 16*pi、(a+b)*h/2 与 a*h/2+b*h/2 都算相同。
 * 交叉核对（cross-check.ts）和逐幕检查里的「结论讲出来没有」（runtime-checks.ts）都靠它。
 * 研究里给判分用的 matchesKey、numbersIn 等与自由页道无关，没有移植。
 */
import { evalExpr, fr, parseExpr, type ExprFunctions, type ExprNode } from './frac'

/** 圆周率是有理数不了的，带 π 的比较用这个近似值并留一点容差；不带 π 的仍然精确比较。 */
const PI = '3.14159265358979323846'

/** 式子里能用的函数。乘方只支持非负整数次（r^2、r^3），这是中学公式里实际会出现的形式。 */
const FUNCTIONS: ExprFunctions = {
  pow: (args) => {
    const [base, exponent] = args
    const times = exponent.toNumber()
    if (!Number.isInteger(times) || times < 0 || times > 12) {
      throw new Error(`乘方 ${times} 次不支持`)
    }
    let result = fr(1)
    for (let index = 0; index < times; index += 1) {
      result = result.mul(base)
    }
    return result
  },
}

const SUPERSCRIPTS: Record<string, string> = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9' }

/** 把各种写法整理成能解析的形式：上标 ² 写成 ^2、π 写成 pi、乘除号写成 * 和 /、「V = …」只留右边。 */
export function tidyValue(text: unknown): string {
  const superscripts = String(text).trim().replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+/g, (run) => `^${[...run].map((char) => SUPERSCRIPTS[char]).join('')}`)
  // 公式常直接用中文写：「(上底+下底)×高÷2」。先换成约定的字母（上底 a、下底 b、高 h、底面积 S、半径 r、直径 d），再按式子比。
  const named = superscripts.replace(/上底/g, 'a').replace(/下底/g, 'b').replace(/底面积/g, 'S').replace(/底边/g, 'a').replace(/半径/g, 'r').replace(/直径/g, 'd').replace(/高/g, 'h').replace(/底/g, 'a')
  const marked = named.replace(/π/g, 'pi').replace(/×/g, '*').replace(/÷/g, '/').replace(/，/g, '').replace(/,/g, '')
  // 数学里字母连写就是相乘：πr²h 是 pi × r² × h，bh 是 b × h。pi 是唯一的两个字母的常量，先护出来再拆。
  const source = marked.replace(/pi(?=[A-Za-z])/g, 'pi*').replace(/pi(?![A-Za-z(])/g, '\u0001').replace(/([A-Za-z])(?=[A-Za-z])/g, '$1*').replace(/\u0001/g, 'pi')
  // 「V = pi*r^2*h」这种带名字的等式只取右边；「1/2 = 2/4」两边都是式子的不拆。
  const equation = /^[A-Za-z]\s*=\s*(.+)$/.exec(source)
  return equation && !equation[1].includes('=') ? equation[1] : source
}

/** 式子解析不出就返回 null（调用方按「不是式子」处理）。 */
export function parseValue(text: unknown): ExprNode | null {
  if (text === null || text === undefined) {
    return null
  }
  const source = tidyValue(text)
  if (!source) {
    return null
  }
  try {
    return parseExpr(source)
  } catch {
    return null
  }
}

function collectNames(node: ExprNode, names: Set<string> = new Set()): Set<string> {
  if (node.t === 'var') {
    names.add(node.name)
  } else if (node.t === 'neg') {
    collectNames(node.a, names)
  } else if (node.t === 'bin') {
    collectNames(node.a, names)
    collectNames(node.b, names)
  } else if (node.t === 'call') {
    node.args.forEach((arg) => collectNames(arg, names))
  }
  return names
}

const normalize = (text: unknown): string =>
  String(text ?? '').replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+/g, (run) => `^${[...run].map((char) => SUPERSCRIPTS[char]).join('')}`).replace(/\s+/g, '').replace(/×/g, '*').replace(/÷/g, '/').replace(/π/g, 'pi').replace(/，/g, '').replace(/,/g, '').toLowerCase().replace(/(\d+)\.0+(?!\d)/g, '$1')

/** 两个写法在数学上是不是同一个数或同一个式子。 */
export function equivalent(left: unknown, right: unknown): boolean {
  if (left === undefined || left === null || right === undefined || right === null) {
    return false
  }
  const a = parseValue(left)
  const b = parseValue(right)
  if (a && b) {
    const namesA = collectNames(a)
    const namesB = collectNames(b)
    const freeA = [...namesA].filter((name) => name !== 'pi')
    const freeB = [...namesB].filter((name) => name !== 'pi')
    if (freeA.length === 0 && freeB.length === 0) {
      try {
        const x = evalExpr(a, { pi: fr(PI) }, FUNCTIONS)
        const y = evalExpr(b, { pi: fr(PI) }, FUNCTIONS)
        if (x.eq(y)) {
          return true
        }
        const gx = x.toNumber()
        const gy = y.toNumber()
        return Math.abs(gx - gy) <= 1e-6 * Math.max(1, Math.abs(gx))
      } catch {
        return false
      }
    }
    if (freeA.length !== freeB.length || freeA.some((name) => !namesB.has(name))) {
      return false
    }
    // 带字母的式子：抽几组数代进去比。环境里要带上 pi，否则 πr²h 这种式子一代入就报「没定义」。
    for (const values of [[2, 5, 3, 7], [11, 2, 9, 4], [3, 13, 1, 6]]) {
      const env: Record<string, ReturnType<typeof fr>> = { pi: fr(PI) }
      freeA.forEach((name, index) => {
        env[name] = fr(values[index % values.length] + (index >= values.length ? index : 0))
      })
      try {
        if (!evalExpr(a, env, FUNCTIONS).eq(evalExpr(b, env, FUNCTIONS))) {
          return false
        }
      } catch {
        return false
      }
    }
    return true
  }
  return normalize(left) === normalize(right)
}

/** 一条结论能拿来比的所有写法：value、expr，以及等式「A = B」的两边（「1/2 = 2/4」同时说了 1/2 和 2/4）。 */
export function formsOf(entry: unknown): string[] {
  const record = (entry ?? {}) as Record<string, unknown>
  const forms: string[] = []
  for (const raw of [record.value, record.expr]) {
    if (raw === undefined || raw === null || String(raw).trim() === '') {
      continue
    }
    const text = String(raw)
    forms.push(text)
    // 「2/5 大」「答案是 84 立方厘米」这种文字里夹着数的，把数也拿出来比。
    if (parseValue(text) === null) {
      for (const match of text.matchAll(/\d+(?:\.\d+)?(?:\s*\/\s*\d+(?:\.\d+)?)?/g)) {
        forms.push(match[0].replace(/\s+/g, ''))
      }
    }
    const equation = /^\s*(.+?)\s*=\s*(.+?)\s*$/.exec(text)
    if (equation && parseValue(equation[1]) !== null && parseValue(equation[2]) !== null) {
      forms.push(equation[1], equation[2])
    }
  }
  return forms
}

const hasMath = (forms: string[]): boolean => forms.some((form) => parseValue(form) !== null)

const textsOf = (entry: unknown, forms: string[]): string[] =>
  [...forms, (entry as Record<string, unknown> | undefined)?.label].filter((item): item is string => typeof item === 'string' && Boolean(item.trim()) && parseValue(item) === null)

/** 「长方形、平行四边形」这种一串里列了几样的，拆成一样一样。 */
const fragmentsOf = (texts: string[]): string[] =>
  texts.flatMap((item) => String(item).split(/[、，,；;或和及与/|\s]+/)).map((item) => item.trim()).filter((item) => item && parseValue(item) === null)

/** 两条结论说的是不是同一个数或式子。双方都是纯文字（比如拼成了什么图形）时，按文字的包含关系比。 */
export function sameResult(left: unknown, right: unknown): boolean {
  const leftForms = formsOf(left)
  const rightForms = formsOf(right)
  if (leftForms.some((a) => rightForms.some((b) => equivalent(a, b)))) {
    return true
  }
  // 两边都有数或式子却对不上，就是真的对不上，不能被相似的名称蒙过去（面积 48 和面积 84）。
  if (hasMath(leftForms) && hasMath(rightForms)) {
    return false
  }
  // 有一边是纯文字（「拼成了长方形」）：拿它去比另一边的文字和名称——动画常把图形名写在名称里、数值字段放面积。
  const leftFragments = fragmentsOf(textsOf(left, leftForms))
  const rightFragments = fragmentsOf(textsOf(right, rightForms))
  const [fewer, more] = leftFragments.length <= rightFragments.length ? [leftFragments, rightFragments] : [rightFragments, leftFragments]
  return fewer.length > 0 && fewer.every((a) => more.some((b) => a.includes(b) || b.includes(a)))
}

/** 页面上是否真的出现了某个数：一字不差最好；分数另认「6 分之 5」；差一个末位舍入（141.3 与 141.4）也算讲了，差得多不算。 */
export function shownIn(texts: string[], value: unknown): boolean {
  const haystack = texts.map((text) => normalize(text)).join('\n')
  if (haystack.includes(normalize(value))) {
    return true
  }
  const fraction = /^\s*(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)\s*$/.exec(String(value ?? ''))
  if (fraction !== null && haystack.includes(`${fraction[2]}分之${fraction[1]}`)) {
    return true
  }
  const target = parseValue(value)
  if (target === null) {
    return false
  }
  let wanted: number
  try {
    wanted = evalExpr(target, { pi: fr(PI) }, FUNCTIONS).toNumber()
  } catch {
    return false
  }
  return texts.some((text) =>
    [...String(text).matchAll(/\d+(?:\.\d+)?/g)].some((match) => {
      const shown = Number(match[0])
      return Math.abs(shown - wanted) <= 0.005 * Math.max(1, Math.abs(wanted))
    }),
  )
}

/** 独立解题的一条结论，动画能不能对上——以独立解题为准，按它说的查。
 *  数或式子（包括「2/5 大」里夹着的数）：动画任意一条结论有同一个数或式子即可。
 *  纯文字：它列的每一样（「长方形、平行四边形」），动画所有结论合起来都得提到。 */
export function coveredByResults(result: unknown, claims: unknown[]): boolean {
  const resultForms = formsOf(result)
  if (hasMath(resultForms)) {
    return claims.some((claim) => formsOf(claim).some((a) => resultForms.some((b) => equivalent(a, b))))
  }
  const required = fragmentsOf(resultForms.filter((item) => typeof item === 'string' && Boolean(item.trim())))
  if (required.length === 0) {
    return false
  }
  const mentioned = fragmentsOf(claims.flatMap((claim) => textsOf(claim, formsOf(claim))))
  return required.every((a) => mentioned.some((b) => a.includes(b) || b.includes(a)))
}
