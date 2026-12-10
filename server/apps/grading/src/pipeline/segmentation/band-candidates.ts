/** 用题号和内容间隙提出整栏题目区域；只提出候选，独立性与完整性仍须视觉确认。 */
import type { CutQuestion, DetectedBox } from '../ports'
import { auditObservedLayout } from './layout-audit'
import { observedElementBox } from './resolve-input'

export interface BandCandidate {
  id: string
  number: number | null
  box: DetectedBox
}

export function proposeQuestionBands(cuts: CutQuestion[]): BandCandidate[] {
  const audit = auditObservedLayout(cuts)
  if (audit.columns.length === 0 || audit.anchors.some((anchor) => anchor.level !== 'sub')) {
    return []
  }
  const byId = new Map(audit.anchors.map((anchor) => [anchor.wordId, anchor]))
  const columns = audit.columns.map((column) => column.anchorIds.map((id) => byId.get(id)!))
  const numbers = columns.flat().map((anchor) => anchor.number)
  // 连续编号仅作为适用条件，重复编号或层级混排交给其他策略，不强行按全页序列拆。
  if (numbers.some((number, index) => index > 0 && number !== numbers[index - 1]! + 1)) {
    return []
  }
  const centers = columns.map((column) => column.reduce((sum, anchor) => sum + anchor.box.x, 0) / column.length)
  const elements = cuts.flatMap((cut) => cut.observation?.elements ?? []).map((element) => ({
    element, box: observedElementBox(element),
  })).filter((entry): entry is { element: typeof entry.element; box: DetectedBox } => entry.box !== null)
  const assignments = elements.map((entry) => {
    const center = entry.box.x + entry.box.width / 2
    let columnIndex = 0
    let distance = Infinity
    for (const [index, anchor] of centers.entries()) {
      const current = Math.abs(center - (anchor + columns[index]![0]!.box.width / 2))
      if (current < distance) {
        columnIndex = index
        distance = current
      }
    }
    return { ...entry, columnIndex }
  })
  const boundaries = [0]
  for (let index = 1; index < columns.length; index += 1) {
    const left = assignments.filter((entry) => entry.columnIndex === index - 1)
    const right = assignments.filter((entry) => entry.columnIndex === index)
    if (!left.length || !right.length) {
      return []
    }
    const leftEdge = Math.max(...left.map((entry) => entry.box.x + entry.box.width))
    const rightEdge = Math.min(...right.map((entry) => entry.box.x))
    boundaries.push((leftEdge + rightEdge) / 2)
  }
  boundaries.push(100)
  const candidates: BandCandidate[] = []
  for (const [columnIndex, anchors] of columns.entries()) {
    const left = boundaries[columnIndex]!
    const width = boundaries[columnIndex + 1]! - left
    const first = anchors[0]!
    const columnElements = assignments.filter((entry) => entry.columnIndex === columnIndex)
    const leading = columnElements.filter((entry) => entry.box.y + entry.box.height <= first.box.y)
    if (leading.length > 0) {
      candidates.push({ id: `column-${columnIndex}-leading`, number: null,
        box: { x: Math.min(left, ...leading.map((entry) => entry.box.x)), y: 0,
          width: Math.max(left + width, ...leading.map((entry) => entry.box.x + entry.box.width)) - Math.min(left, ...leading.map((entry) => entry.box.x)),
          height: Math.min(first.box.y, ...columnElements.filter((entry) => entry.element.words.some((word) => word.id === first.wordId)).map((entry) => entry.box.y)) } })
    }
    for (const [index, anchor] of anchors.entries()) {
      const next = anchors[index + 1]
      const assigned = columnElements.filter((entry) => {
        const center = entry.box.y + entry.box.height / 2
        return center >= anchor.box.y && (!next || center < next.box.y)
      })
      const top = index === 0 && leading.length === 0 ? 0 : Math.min(anchor.box.y, ...assigned.map((entry) => entry.box.y))
      const bottom = next ? Math.max(next.box.y, ...assigned.map((entry) => entry.box.y + entry.box.height)) : 100
      const x = assigned.length ? Math.min(...assigned.map((entry) => entry.box.x), anchor.box.x) : left
      const right = assigned.length ? Math.max(...assigned.map((entry) => entry.box.x + entry.box.width), anchor.box.x + anchor.box.width) : left + width
      candidates.push({ id: anchor.wordId, number: anchor.number,
        box: { x, y: top, width: right - x, height: bottom - top } })
    }
  }
  return candidates
}
