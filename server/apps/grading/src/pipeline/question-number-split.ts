/**
 * 按题号把过粗的切题框二次切开。
 *
 * 为什么需要：百度 paper_cut_edu 在稀疏试卷上切得准，但遇到密集排版（强化训练那种
 * 题目一栏挨一栏）会把大半页糊成一个块。实测一张作业页只返回 2 块，其中一块覆盖
 * 页面 75%，孩子看到的就是「整页只有 2 题」。切题供应商没有粒度参数可调，
 * 只能拿 OCR 的行位置自己按题号切。
 *
 * 三条规则，都只用相对位置，不绑具体某页：
 * 1. **题号层级回退**：优先按大题号（`1.` `2、`）切；整页一个大题号都没有时
 *    （练习册常见：一个大题下面挂 `(1)`–`(8)`）退到按括号小题号切。
 * 2. **按列切**：练习册常有双栏，题号行按左边界聚成列，列内按 y 切、列间按 x 排。
 * 3. **纵向带而不是行并集**：每题的范围取「本题首行 → 同列下一题首行」，
 *    这样孩子写在题下的过程即使 OCR 没认出来也不会被裁掉。
 */
import type { DetectedBox } from './ports'

/** OCR 的一行文字：location 已换算成整页百分比。 */
export interface TextLine {
  text: string
  box: DetectedBox
}

/** 题号层级：先大题号，没有再用括号小题号。 */
export type NumberingLevel = 'major' | 'sub'

/**
 * 大题号行：行首 1–2 位阿拉伯数字 + 分隔符，且分隔符后面不是数字。
 * 后面这个否定断言是为了放过「1.5×3」这类以小数开头的算式行。
 * 全角括号开头的「（1）」不算大题号，它是小题。
 */
const MAJOR_NUMBER = /^\s*(\d{1,2})\s*[.．、)）](?!\d)/
/**
 * 括号小题号：「(1)」「（1）」。
 * 这里不要跟大题号那样加「后面不是数字」的断言：括号已经能排除小数，
 * 而「(4)1.4-3.6」这种题号后直接跟数字的写法很常见，加了会漏掉一半题号。
 */
const SUB_NUMBER = /^\s*[（(]\s*(\d{1,2})\s*[)）]/

/** 左边界相差不超过整页宽度 8% 的题号行算同一列。 */
const COLUMN_TOLERANCE = 8

export function isMajorQuestionLine(text: string): boolean {
  return MAJOR_NUMBER.test(text)
}

export function isSubQuestionLine(text: string): boolean {
  return SUB_NUMBER.test(text)
}

/**
 * 选这一页该按哪一级题号切。
 * 两级都不到 2 个时返回 null：切不动，交给调用方保留供应商原框。
 */
export function pickNumberingLevel(lines: TextLine[]): NumberingLevel | null {
  const major = lines.filter((line) => isMajorQuestionLine(line.text)).length
  if (major >= 2) return 'major'
  const sub = lines.filter((line) => isSubQuestionLine(line.text)).length
  if (sub >= 2) return 'sub'
  return null
}

function isQuestionLine(text: string, level: NumberingLevel): boolean {
  return level === 'major' ? isMajorQuestionLine(text) : isSubQuestionLine(text)
}

/**
 * 把一个切题框按框内题号拆成多个框。
 *
 * 只有找到 **2 个或以上**题号行时才拆：一个框里只有一个题号，说明它本来就是一道题，
 * 拆了只会把题干和作答分家。
 */
export function splitBlockByQuestionNumber(
  block: DetectedBox,
  lines: TextLine[],
  level: NumberingLevel,
): DetectedBox[] {
  const inside = lines
    .filter((line) => isInside(block, line.box))
    .sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x)
  const numbered = inside.filter((line) => isQuestionLine(line.text, level))
  if (numbered.length < 2) return [block]

  // 前置文字可能是共同材料；没有可靠的关联证据时不能让后续小问丢失上下文。
  if (level === 'sub' && inside.some((line) => line.box.y < numbered[0]!.box.y)) {
    return [block]
  }

  const columns = clusterColumns(numbered)
  // 切线穿过已识别文字时无法证明内容归属，整块保留以免截断作答。
  for (const column of columns) {
    const marks = [...column].sort((a, b) => a.box.y - b.box.y)
    for (const mark of marks.slice(1)) {
      const crossesBoundary = inside.some((line) =>
        line.box.y < mark.box.y &&
        line.box.y + line.box.height > mark.box.y &&
        line.box.x < mark.box.x + mark.box.width &&
        line.box.x + line.box.width > mark.box.x,
      )
      if (crossesBoundary) {
        return [block]
      }
    }
  }
  const boxes: DetectedBox[] = []
  columns.forEach((column, columnIndex) => {
    const marks = [...column].sort((a, b) => a.box.y - b.box.y)
    marks.forEach((mark, index) => {
      const next = marks[index + 1]
      // 纵向带上界：第一题顺便收下它上方的引导语 / 板块标题（只在最左列收，
      // 否则引导语会被复制到每一列的第一题）。
      const top = index === 0
        ? (columnIndex === 0 ? leadingTop(block, inside, mark) : mark.box.y)
        : mark.box.y
      // 纵向带下界：同列下一题的开头；同列最后一题到框底，避免裁掉作答过程。
      const bottom = next ? next.box.y : block.y + block.height
      const box = clampTo(block, {
        // 单栏时题号行可能远短于手写过程，沿用原框全宽才能保留作答。
        x: columns.length === 1 ? block.x : columnLeft(column),
        y: top,
        width: columns.length === 1 ? block.width : columnWidth(column),
        height: bottom - top,
      })
      if (box) boxes.push(box)
    })
  })

  // 拆出来至少两段才算有效；否则保留供应商原框。
  return boxes.length >= 2 ? boxes : [block]
}

/** 行中心落在框内即算框内的行。 */
function isInside(block: DetectedBox, line: DetectedBox): boolean {
  const centerY = line.y + line.height / 2
  const centerX = line.x + line.width / 2
  return (
    centerY >= block.y &&
    centerY <= block.y + block.height &&
    centerX >= block.x &&
    centerX <= block.x + block.width
  )
}

/**
 * 按左边界聚列。1 列页返回单元素数组，行为与「不分栏」一致。
 * 列内成员要求左边界接近，避免把居中标题误判成新列。
 */
function clusterColumns(numbered: TextLine[]): TextLine[][] {
  const byLeft = [...numbered].sort((a, b) => a.box.x - b.box.x)
  const columns: TextLine[][] = []
  for (const line of byLeft) {
    const last = columns[columns.length - 1]
    const anchor = last?.[0]?.box.x
    if (last && anchor !== undefined && Math.abs(line.box.x - anchor) <= COLUMN_TOLERANCE) {
      last.push(line)
    } else {
      columns.push([line])
    }
  }
  return columns
}

/** 本题上方（同一列内、题号行之前）的引导语行，用来把板块说明留在第一题里。 */
function leadingTop(block: DetectedBox, inside: TextLine[], mark: TextLine): number {
  const columnLeftEdge = mark.box.x
  const above = inside.filter(
    (line) =>
      line.box.y < mark.box.y &&
      Math.abs(line.box.x - columnLeftEdge) <= COLUMN_TOLERANCE,
  )
  return above.length > 0 ? Math.min(...above.map((line) => line.box.y)) : block.y
}

function columnLeft(column: TextLine[]): number {
  return Math.min(...column.map((line) => line.box.x))
}

function columnWidth(column: TextLine[]): number {
  const left = columnLeft(column)
  const right = Math.max(...column.map((line) => line.box.x + line.box.width))
  return right - left
}

/**
 * 夹回原框范围：切分只做「细拆」，不该让新框吃到相邻框的地盘，
 * 也不该因为 OCR 行位置略宽而越出原框。
 */
function clampTo(limit: DetectedBox, box: DetectedBox): DetectedBox | null {
  if (!(box.height > 0) || !(box.width > 0)) return null
  const right = Math.min(box.x + box.width, limit.x + limit.width)
  const bottom = Math.min(box.y + box.height, limit.y + limit.height)
  const left = Math.max(box.x, limit.x)
  const top = Math.max(box.y, limit.y)
  const width = right - left
  const height = bottom - top
  if (!(width > 0) || !(height > 0)) return null
  return { x: left, y: top, width, height }
}
