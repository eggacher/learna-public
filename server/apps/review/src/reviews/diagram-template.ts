/** 带图新题模板：程序依据同一份数据生成题干、核对答案并提供绘图数据。 */
import { readSafeLabel, verifyCylinderNet, verifyPlaneGeometry, verifySegmentPath, type VerifiedDiagramQuestion } from './diagram-geometry'

export interface DiagramDataPoint {
  label: string
  value: number
}

export interface DiagramTemplateQuestion {
  type: 'BAR_CHART' | 'TABLE' | 'LINE_CHART' | 'PIE_CHART'
  title: string
  unit: string
  entries: DiagramDataPoint[]
  operation: 'READ' | 'SUM' | 'DIFFERENCE' | 'AVERAGE' | 'MAX'
  selected: number[]
}

/** 模型只给受限数据与问法；不接受自由题干替代程序生成的题干。 */
export function verifyDiagramQuestion(value: unknown, modelAnswer: string): VerifiedDiagramQuestion | null {
  if (!value || typeof value !== 'object') {
    return null
  }
  const fields = value as Record<string, unknown>
  if (fields.type === 'CYLINDER_NET') {
    return verifyCylinderNet(fields, modelAnswer)
  }
  if (fields.type === 'ROUTE' || fields.type === 'LINE_SEGMENT') {
    return verifySegmentPath(fields, modelAnswer)
  }
  if (fields.type === 'RECTANGLE' || fields.type === 'RIGHT_TRIANGLE') {
    return verifyPlaneGeometry(fields, modelAnswer)
  }
  if ((fields.type !== 'BAR_CHART' && fields.type !== 'TABLE' && fields.type !== 'LINE_CHART' && fields.type !== 'PIE_CHART') ||
      (fields.operation !== 'READ' && fields.operation !== 'SUM' && fields.operation !== 'DIFFERENCE' &&
       fields.operation !== 'AVERAGE' && fields.operation !== 'MAX')) {
    return null
  }
  const title = readSafeLabel(fields.title, 24)
  const unit = fields.unit === '%' ? '%' : readSafeLabel(fields.unit, 8)
  if (!title || !unit || !Array.isArray(fields.entries) || fields.entries.length < 2 || fields.entries.length > 8) {
    return null
  }
  const entries: DiagramDataPoint[] = []
  for (const item of fields.entries) {
    if (!item || typeof item !== 'object') {
      return null
    }
    const entry = item as Record<string, unknown>
    const label = readSafeLabel(entry.label, 12)
    if (!label || typeof entry.value !== 'number' || !Number.isSafeInteger(entry.value) || entry.value < 0 || entry.value > 1000) {
      return null
    }
    entries.push({ label, value: entry.value })
  }
  if (fields.type === 'PIE_CHART' && (unit !== '%' || entries.some((entry) => entry.value === 0) || entries.reduce((total, entry) => total + entry.value, 0) !== 100)) {
    return null
  }
  // 横轴点过密会压住标签，不让不可读的折线图通过。
  if (fields.type === 'LINE_CHART' && (entries.length > 6 || entries.some((entry) => entry.label.length > 4))) {
    return null
  }
  if (new Set(entries.map((entry) => entry.label)).size !== entries.length || !Array.isArray(fields.selected)) {
    return null
  }
  const selected = fields.selected
  const expectedCount = fields.operation === 'READ' ? 1 : 2
  if (selected.length !== expectedCount || selected.some((index) => !Number.isInteger(index) || index < 0 || index >= entries.length) ||
      new Set(selected).size !== selected.length) {
    return null
  }
  const first = entries[selected[0]]!
  const second = expectedCount === 2 ? entries[selected[1]]! : null
  let answer: number
  let question: string
  if (fields.operation === 'READ') {
    answer = first.value
    question = `根据${title}，${first.label}是多少${unit}？`
  } else if (fields.operation === 'SUM' && second) {
    answer = first.value + second.value
    question = `根据${title}，${first.label}和${second.label}一共是多少${unit}？`
  } else if (fields.operation === 'DIFFERENCE' && second) {
    answer = Math.abs(first.value - second.value)
    question = `根据${title}，${first.label}和${second.label}相差多少${unit}？`
  } else if (fields.operation === 'AVERAGE' && second) {
    answer = (first.value + second.value) / 2
    if (!Number.isSafeInteger(answer)) {
      return null
    }
    question = `根据${title}，${first.label}和${second.label}的平均数是多少${unit}？`
  } else if (fields.operation === 'MAX' && second) {
    answer = Math.max(first.value, second.value)
    question = `根据${title}，${first.label}和${second.label}中较大的数是多少${unit}？`
  } else {
    return null
  }
  const normalized = modelAnswer.normalize('NFKC').replace(/\s+/g, '')
  if (normalized !== String(answer) && normalized !== `${answer}${unit}`) {
    return null
  }
  return {
    diagram: { type: fields.type, title, unit, entries, operation: fields.operation, selected },
    question,
    standardAnswer: String(answer),
  }
}

