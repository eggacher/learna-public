/** 从检测证据提取候选题号和分栏线索；只提出候选，不把几何线索冒充安全切题。 */
import type { CutQuestion, DetectedBox } from '../ports'
import type { ObservedWord } from './observations'

export interface NumberAnchor {
  wordId: string
  number: number
  level: 'major' | 'sub'
  box: DetectedBox
  issues: string[]
}

export interface LayoutAudit {
  version: 1
  status: 'needs-review'
  /** 未确认识别覆盖、独立性和归属前，规划器不能接收 complete。 */
  coverage: 'unknown'
  anchors: NumberAnchor[]
  columns: { anchorIds: string[] }[]
  issues: string[]
}

function parseAnchor(word: ObservedWord): NumberAnchor | null {
  const circled = /^\s*([①②③④⑤⑥⑦⑧⑨⑩])/.exec(word.text)
  if (circled) {
    return { wordId: word.id, number: '①②③④⑤⑥⑦⑧⑨⑩'.indexOf(circled[1]!) + 1, level: 'sub', box: { ...word.box }, issues: ['NUMBERING_CIRCLED'] }
  }
  const sub = /^\s*[（(]\s*(\d{1,2})\s*[)）]/.exec(word.text)
  const major = /^\s*(\d{1,2})\s*[.．、](?!\d)/.exec(word.text)
  // OCR 漏掉右括号时仅保留疑似锚点，不能将数学表达式直接认作题号。
  const damaged = /^\s*[（(]\s*(\d{1,2})(?=\s)/.exec(word.text)
  const match = sub ?? major ?? damaged
  if (!match) {
    return null
  }
  const issues: string[] = []
  if (!sub && !major) {
    issues.push('NUMBERING_DAMAGED')
  }
  if (word.writing !== 'print') {
    issues.push('NUMBERING_NOT_PRINT')
  }
  return { wordId: word.id, number: Number(match[1]), level: major ? 'major' : 'sub',
    box: { ...word.box }, issues }
}

function candidateColumns(anchors: NumberAnchor[]): { anchorIds: string[] }[] {
  if (anchors.length === 0) {
    return []
  }
  const sorted = [...anchors].sort((first, second) => first.box.x - second.box.x)
  let boundary = -1
  let largestGap = 20
  // 两边都至少有两个锚点才提出双栏候选，居中标题或缩进不能单独构成一栏。
  for (let index = 2; index <= sorted.length - 2; index += 1) {
    const gap = sorted[index]!.box.x - sorted[index - 1]!.box.x
    if (gap > largestGap) {
      largestGap = gap
      boundary = index
    }
  }
  const groups = boundary < 0 ? [sorted] : [sorted.slice(0, boundary), sorted.slice(boundary)]
  return groups.map((group) => ({
    anchorIds: group.sort((first, second) => first.box.y - second.box.y || first.box.x - second.box.x)
      .map((anchor) => anchor.wordId),
  }))
}

export function auditObservedLayout(cuts: CutQuestion[]): LayoutAudit {
  const anchors: NumberAnchor[] = []
  const issues = new Set<string>(['COVERAGE_UNVERIFIED', 'OWNERSHIP_UNVERIFIED'])
  for (const cut of cuts) {
    if (!cut.observation) {
      issues.add('OBSERVATIONS_MISSING')
      continue
    }
    for (const issue of cut.observation.issues) {
      issues.add(issue)
    }
    for (const element of cut.observation.elements) {
      if (element.words.length === 0) {
        issues.add('NON_TEXT_ELEMENT_PRESENT')
      }
      for (const word of element.words) {
        const anchor = parseAnchor(word)
        if (anchor) {
          anchors.push(anchor)
          for (const issue of anchor.issues) {
            issues.add(issue)
          }
        }
      }
    }
  }
  const columns = candidateColumns(anchors)
  if (columns.length > 1) {
    issues.add('COLUMN_LAYOUT_CANDIDATE')
    if (cuts.some((cut) => cut.box.width > 60)) {
      issues.add('COARSE_BOX_SPANS_COLUMNS')
    }
  }
  return { version: 1, status: 'needs-review', coverage: 'unknown', anchors, columns, issues: [...issues] }
}
