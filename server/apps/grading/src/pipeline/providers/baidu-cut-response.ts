/** 解析同一次百度切题返回的题框、元素与文字；保留缺失证据，不静默丢题。 */
import { GradingProviderError, type CutQuestion } from '../ports'
import { asRecord } from '../unknown-record'
import type { ObservedElement, ObservedWord, QuestionObservation } from '../segmentation/observations'
import { boxOfPolygon, boxOfRectangle, validPageSize } from './baidu-cut-geometry'

type PageImage = { image: Buffer; contentType: string; width: number; height: number }

function sourceType(value: unknown): string | null {
  if (typeof value === 'string' && /^\d+$/.test(value)) {
    return value
  }
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0) {
    return String(value)
  }
  return null
}

function confidenceOf(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1 ? value : null
}

function parseWords(value: unknown, elementId: string, page: PageImage, issues: string[]): ObservedWord[] {
  if (!Array.isArray(value)) {
    issues.push(`${elementId}:WORDS_MISSING`)
    return []
  }
  const words: ObservedWord[] = []
  for (const [index, item] of value.entries()) {
    const record = asRecord(item)
    const box = boxOfRectangle(record?.word_location, page.width, page.height)
    const id = `${elementId}:w${index}`
    if (!record || typeof record.word !== 'string' || !record.word.trim() || !box) {
      issues.push(`${id}:WORD_INVALID`)
      continue
    }
    const writing = record.word_type === 'print' || record.word_type === 'handwriting'
      ? record.word_type : 'unknown'
    if (writing === 'unknown') {
      issues.push(`${id}:WRITING_UNKNOWN`)
    }
    words.push({ id, text: record.word, box, writing })
  }
  return words
}

function parseElements(value: unknown, questionId: string, page: PageImage, issues: string[]): ObservedElement[] {
  if (!Array.isArray(value) || value.length === 0) {
    issues.push(`${questionId}:ELEMENTS_MISSING`)
    return []
  }
  const elements: ObservedElement[] = []
  for (const [index, item] of value.entries()) {
    const id = `${questionId}:e${index}`
    const record = asRecord(item)
    if (!record) {
      issues.push(`${id}:ELEMENT_INVALID`)
      continue
    }
    const box = boxOfPolygon(asRecord(record.elem_location)?.points, page.width, page.height)
    if (!box) {
      issues.push(`${id}:ELEMENT_LOCATION_INVALID`)
    }
    const element: ObservedElement = {
      id, box, sourceType: sourceType(record.elem_type), confidence: confidenceOf(record.elem_probability),
      words: parseWords(record.elem_word, id, page, issues),
    }
    if (element.sourceType === null || element.confidence === null) {
      issues.push(`${id}:ELEMENT_METADATA_INVALID`)
    }
    // 没有 OCR 文字的元素仍可能是图表或手写内容，必须保留其区域。
    elements.push(element)
  }
  return elements
}

export function parseBaiduCuts(value: unknown, page: PageImage): CutQuestion[] {
  const response = asRecord(value)
  if (!validPageSize(page.width, page.height) || !Array.isArray(response?.qus_result) ||
    response.error_code !== undefined) {
    throw new GradingProviderError('BAD_RESPONSE', 'baidu-papercut', '切题响应或页面尺寸无效')
  }
  if (response.qus_result_num !== undefined && response.qus_result_num !== response.qus_result.length) {
    throw new GradingProviderError('BAD_RESPONSE', 'baidu-papercut', '返回题数与题框数量不符')
  }
  return response.qus_result.map((item: unknown, index: number): CutQuestion => {
    const record = asRecord(item)
    const box = boxOfPolygon(asRecord(record?.qus_location)?.points, page.width, page.height)
    if (!record || !box) {
      // 有题目但坐标无效时拒绝整页，避免 flatMap 过滤后剩下的题被误当成完整报告。
      throw new GradingProviderError('BAD_RESPONSE', 'baidu-papercut', '返回题框坐标无效')
    }
    const id = `q${index}`
    const issues: string[] = []
    const observation: QuestionObservation = {
      id, source: 'baidu-paper-cut', sourceType: sourceType(record.qus_type),
      confidence: confidenceOf(record.qus_probability),
      elements: parseElements(record.qus_element, id, page, issues), issues,
    }
    if (observation.sourceType === null || observation.confidence === null) {
      issues.push(`${id}:QUESTION_METADATA_INVALID`)
    }
    return { box, image: page.image, contentType: page.contentType, observation }
  })
}
