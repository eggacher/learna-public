/** 从增量 JSON 中只提取完整句段，不向孩子暴露半截数学公式或 JSON 转义。 */
export type StreamField = 'text' | 'fullSolution'

function readString(source: string, start: number): { value: string; end: number; complete: boolean } | null {
  if (source[start] !== '"') {
    return null
  }
  let index = start + 1
  let safeEnd = index
  while (index < source.length) {
    const char = source[index]
    if (char === '"') {
      return { value: JSON.parse(source.slice(start, index + 1)), end: index + 1, complete: true }
    }
    if (char === '\\') {
      if (index + 1 >= source.length) break
      if (source[index + 1] === 'u') {
        if (index + 6 > source.length || !/^[0-9a-fA-F]{4}$/.test(source.slice(index + 2, index + 6))) break
        index += 6
      } else {
        index += 2
      }
    } else {
      index++
    }
    safeEnd = index
  }
  try {
    return { value: JSON.parse(`${source.slice(start, safeEnd)}"`), end: safeEnd, complete: false }
  } catch {
    return null
  }
}

/** 只在顶层字段位置读字符串，避免把内容里的字段名误当结构。 */
export function readPartialOutput(source: string): Partial<Record<StreamField, string>> {
  const result: Partial<Record<StreamField, string>> = {}
  let index = source.indexOf('{') + 1
  if (!index) return result
  while (index < source.length) {
    while (/[\s,]/.test(source[index] ?? '') && index < source.length) index++
    const key = readString(source, index)
    if (!key?.complete) break
    index = key.end
    while (/\s/.test(source[index] ?? '') && index < source.length) index++
    if (source[index++] !== ':') break
    while (/\s/.test(source[index] ?? '') && index < source.length) index++
    if (source.startsWith('null', index)) {
      index += 4
      continue
    }
    const value = readString(source, index)
    if (!value) break
    if (key.value === 'text' || key.value === 'fullSolution') {
      result[key.value] = value.value
    }
    if (!value.complete) break
    index = value.end
  }
  return result
}

/** 只输出句号、问号或换行之前的完整段，未闭合的公式留在缓冲区。 */
export function completeSegments(text: string): string {
  let math: '$' | '$$' | '\\)' | '\\]' | null = null
  let end = 0
  for (let index = 0; index < text.length; index++) {
    const pair = text.slice(index, index + 2)
    if (pair === '\\(' && !math) { math = '\\)'; index++; continue }
    if (pair === '\\[' && !math) { math = '\\]'; index++; continue }
    if (math && pair === math) { math = null; index++; continue }
    if (pair === '$$' && (!math || math === '$$')) { math = math ? null : '$$'; index++; continue }
    if (text[index] === '$' && (!math || math === '$') && text[index - 1] !== '\\') { math = math ? null : '$'; continue }
    if (!math && /[。！？!?\n]/.test(text[index])) end = index + 1
  }
  return text.slice(0, end)
}
