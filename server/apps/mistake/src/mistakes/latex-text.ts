/**
 * 裸 LaTeX 补定界符（2026-12-08 拍板 A）。
 *
 * 模型偶尔把公式写成 `2\frac{1}{4}x=3`（没有 `$...$`），而前端只渲染定界符内的公式，
 * 其余按字面文本转义，屏幕上就露出 `\frac{1}{4}` 原文。落库前统一补齐，
 * 列表摘录、详情页、检索切片读到的都是同一份可用文本。
 *
 * 只动「反斜杠命令 + 紧跟的参数组」，不碰普通文字：`\frac`、`\sqrt`、`\pi` 这类命令
 * 连同 `{…}` 参数包进 `$…$`；已经带定界符的段落原样保留；`\\`、`\$` 这类转义符不当作命令。
 */

/** 与前端 `math-html.ts` 同一套定界符：段内的公式已经是好的，不再二次包装。 */
const DELIMITER_PATTERN = /\$\$[\s\S]+?\$\$|\$[^$\n]+?\$|\\\([\s\S]+?\\\)|\\\[[\s\S]+?\\\]/g

/** 一条公式最多吃 4 个参数组，避免把后面正常的 `{…}` 文字也吞进来。 */
const MAX_ARGUMENT_GROUPS = 4

export function normalizeLatexDelimiters(text: string): string {
  if (!text.includes('\\')) {
    return text
  }
  let output = ''
  let offset = 0
  for (const match of text.matchAll(DELIMITER_PATTERN)) {
    output += wrapBareCommands(text.slice(offset, match.index))
    output += match[0]
    offset = match.index! + match[0].length
  }
  return output + wrapBareCommands(text.slice(offset))
}

/** 把段内每条裸命令各自包起来：`2\frac{1}{4}x` → `2$\frac{1}{4}$x`。 */
function wrapBareCommands(segment: string): string {
  if (!segment.includes('\\')) {
    return segment
  }
  let output = ''
  let cursor = 0
  while (cursor < segment.length) {
    const commandStart = segment.indexOf('\\', cursor)
    if (commandStart === -1) {
      return output + segment.slice(cursor)
    }
    output += segment.slice(cursor, commandStart)
    // `\\` 是转义反斜杠（路径、正则里的写法），不是命令
    if (segment[commandStart + 1] === '\\') {
      output += '\\\\'
      cursor = commandStart + 2
      continue
    }
    const commandEnd = endOfCommand(segment, commandStart)
    if (commandEnd === commandStart) {
      // 不是命令（`\\`、`\$`、行尾孤立反斜杠）：原样留下，从下一个字符继续找
      output += '\\'
      cursor = commandStart + 1
      continue
    }
    output += `$${segment.slice(commandStart, commandEnd)}$`
    cursor = commandEnd
  }
  return output
}

/** 读一条反斜杠命令：命令名 + 参数组 + 紧跟的上下标，返回结束位置（不是命令则原样返回起点）。 */
function endOfCommand(segment: string, start: number): number {
  let cursor = start + 1
  while (cursor < segment.length && isAsciiLetter(segment[cursor]!)) {
    cursor += 1
  }
  if (cursor === start + 1) {
    return start
  }
  // 后面跟着不闭合的 `{`：残缺片段（识别被截断），包起来只会让 KaTeX 渲染成红字
  if (segment[cursor] === '{' && endOfBraceGroup(segment, cursor) === cursor) {
    return start
  }
  for (let groups = 0; groups < MAX_ARGUMENT_GROUPS; groups += 1) {
    const next = endOfBraceGroup(segment, cursor)
    if (next === cursor) {
      break
    }
    cursor = next
  }
  // `\pi^2`、`\frac{1}{4}_1`：上下标仍属于这条公式
  while (segment[cursor] === '^' || segment[cursor] === '_') {
    const next = endOfBraceGroup(segment, cursor + 1)
    cursor = next === cursor + 1 ? cursor + 2 : next
  }
  return cursor
}

/** 读一个 `{…}` 组（允许嵌套），返回组结束后的位置；不是组或括号不闭合时返回起点。 */
function endOfBraceGroup(segment: string, start: number): number {
  if (segment[start] !== '{') {
    return start
  }
  let depth = 0
  for (let cursor = start; cursor < segment.length; cursor += 1) {
    if (segment[cursor] === '{') {
      depth += 1
    } else if (segment[cursor] === '}') {
      depth -= 1
      if (depth === 0) {
        return cursor + 1
      }
    }
  }
  return start
}

function isAsciiLetter(character: string): boolean {
  return (character >= 'a' && character <= 'z') || (character >= 'A' && character <= 'Z')
}
