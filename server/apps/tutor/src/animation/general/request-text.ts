/**
 * 通用演示读题用到的题面文本解析（S18 通用道）：题面里出现过的数、成对说的尺寸、几刀几块、半径直径、正几边形。
 * 只认最常见的说法；说了不止一个不同的数就当没说清，不硬猜。
 */

/** 题面里成对说的尺寸：「横5竖4」「长10厘米、宽4厘米」「5乘5」，都读成 (横, 竖)。 */
export function mentionedSizes(text: string): [number, number][] {
  const sizes: [number, number][] = []
  const patterns = [
    /(?:横长|横)\s*(\d+)\s*(?:厘米|厘米|分米|米|mm)?\s*[、，,和及]?\s*(?:竖宽|竖高|竖)\s*(\d+)/g,
    /长\s*(\d+)\s*(?:厘米|分米|米)?\s*[、，,和及]?\s*宽\s*(\d+)/g,
    /(\d+)\s*(?:乘|×|x|X)\s*(\d+)/g,
  ]
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      sizes.push([Number(match[1]), Number(match[2])])
    }
  }
  return sizes
}

/** 尺寸和题目里成对说的每一个都对不上横竖次序时，返回给模型看的原因。 */
export function orientationMismatch(text: string, size: { width: number; height: number }): string | null {
  const said = mentionedSizes(text)
  if (said.length === 0 || said.some(([width, height]) => width === size.width && height === size.height)) {
    return null
  }
  const swapped = said.find(([width, height]) => width === size.height && height === size.width)
  return swapped ? `题目里说的是横 ${swapped[0]} 竖 ${swapped[1]}，不是横 ${size.width} 竖 ${size.height}` : '题目里没有横竖是这样的尺寸'
}

/** 题面里「半径几」「直径几」的读数；说了不止一个不同的数就当没说清。 */
export function mentionedMeasure(text: string, word: string): number | null {
  const found = new Set<number>()
  // 模板字符串里的反斜杠要写两遍，否则 \s、\d 会被当成字符串转义吃掉，正则永远匹配不上。
  for (const match of text.matchAll(new RegExp(`${word}\\s*(?:是|为|等于|约|大概|长)?\\s*(\\d+(?:\\.\\d+)?)`, 'g'))) {
    found.add(Number(match[1]))
  }
  return found.size === 1 ? [...found][0] : null
}

/** 题面里出现过的数（含小数）。 */
export function numbersIn(text: string): Set<number> {
  return new Set((text.match(/\d+(?:\.\d+)?/g) ?? []).map(Number))
}

/** 题面说「几刀」「几块」时读出来；说了不止一个不同的数就当没说清。 */
export function mentionedCount(text: string, unit: string): number | null {
  const found = new Set<number>()
  for (const match of text.matchAll(new RegExp(`([一二两三四五六七八九十]+|\\d+)\\s*${unit}`, 'g'))) {
    const parsed = parseCount(match[1])
    if (parsed !== null) {
      found.add(parsed)
    }
  }
  return found.size === 1 ? [...found][0] : null
}

/** 「正十二边形」这类说法里的边数。 */
export function mentionedPolygonEdges(text: string): number | null {
  const found = new Set<number>()
  for (const match of text.matchAll(/正([一二两三四五六七八九十]+|\d+)边形/g)) {
    const parsed = parseCount(match[1])
    if (parsed !== null) {
      found.add(parsed)
    }
  }
  return found.size === 1 ? [...found][0] : null
}

const DIGITS: Record<string, number> = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }

function parseCount(token: string): number | null {
  if (/^\d+$/.test(token)) {
    return Number(token)
  }
  if (token in DIGITS) {
    return DIGITS[token]
  }
  if (!token.includes('十')) {
    return null
  }
  const [tens, ones] = token.split('十')
  if ((tens !== '' && !(tens in DIGITS)) || (ones !== '' && !(ones in DIGITS))) {
    return null
  }
  return (tens === '' ? 1 : DIGITS[tens]) * 10 + (ones === '' ? 0 : DIGITS[ones])
}
