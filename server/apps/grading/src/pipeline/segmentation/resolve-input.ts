/** 将语义归属响应绑定到已有检测区域；模型只选 ID，坐标始终来自检测证据。 */
import { GradingProviderError, type CutQuestion, type DetectedBox } from '../ports'
import type { ObservedElement } from './observations'
import type { PageSegmentationInput, QuestionCandidate } from './types'
import { asRecord } from '../unknown-record'

function invalidResponse(): never {
  throw new GradingProviderError('BAD_RESPONSE', 'layout', '内容归属响应无效')
}

function stringArray(value: unknown): string[] {
  if (!Array.isArray(value) || !value.every((item): item is string => typeof item === 'string' && item.length > 0)) {
    return invalidResponse()
  }
  if (new Set(value).size !== value.length) {
    return invalidResponse()
  }
  return value
}

/** 元素框有时比词框小，必须连同检测到的词框一起覆盖，避免裁掉字符边缘。 */
export function observedElementBox(element: ObservedElement): DetectedBox | null {
  const boxes = [...(element.box ? [element.box] : []), ...element.words.map((word) => word.box)]
  if (boxes.length === 0) {
    return null
  }
  const x = Math.min(...boxes.map((box) => box.x))
  const y = Math.min(...boxes.map((box) => box.y))
  return { x, y, width: Math.max(...boxes.map((box) => box.x + box.width)) - x,
    height: Math.max(...boxes.map((box) => box.y + box.height)) - y }
}

function parseCandidate(value: unknown): QuestionCandidate {
  const record = asRecord(value)
  if (!record || typeof record.id !== 'string' || !record.id ||
    typeof record.order !== 'number' || !Number.isInteger(record.order) || record.order < 0 ||
    (record.role !== 'question' && record.role !== 'example') ||
    (record.independence !== 'independent' && record.independence !== 'unknown')) {
    return invalidResponse()
  }
  return { id: record.id, order: record.order, role: record.role, independence: record.independence,
    blockIds: stringArray(record.blockIds), materialIds: stringArray(record.materialIds) }
}

export function bindLayoutResponse(value: unknown, cuts: CutQuestion[]): PageSegmentationInput {
  const record = asRecord(value)
  if (!record || !Array.isArray(record.questions) || record.questions.length > 80 ||
    (record.coverage !== 'complete' && record.coverage !== 'unknown')) {
    return invalidResponse()
  }
  const materials = new Set(stringArray(record.materialIds))
  const decorations = new Set(stringArray(record.decorationIds))
  const elements = cuts.flatMap((cut) => cut.observation?.elements ?? [])
  const ids = new Set(elements.map((element) => element.id))
  if (ids.size !== elements.length || [...materials, ...decorations].some((id) => !ids.has(id)) ||
    [...materials].some((id) => decorations.has(id))) {
    return invalidResponse()
  }
  const candidates = record.questions.map(parseCandidate)
  if (candidates.some((candidate) => [...candidate.blockIds, ...candidate.materialIds].some((id) => !ids.has(id)))) {
    return invalidResponse()
  }
  const blocks: PageSegmentationInput['blocks'] = []
  for (const element of elements) {
    const box = observedElementBox(element)
    if (!box) {
      return invalidResponse()
    }
    blocks.push({ id: element.id, box,
      kind: materials.has(element.id) ? 'material' : decorations.has(element.id) ? 'decoration' : 'content' })
  }
  // 已知缺失不能由模型一句“完整”覆盖；仍须通过规划器的归属和交叠校验。
  const missingEvidence = cuts.some((cut) => !cut.observation || cut.observation.issues.length > 0)
  return { blocks, candidates, coverage: missingEvidence ? 'unknown' : record.coverage }
}
