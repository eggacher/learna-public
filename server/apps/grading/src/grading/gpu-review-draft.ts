/** 读取预览快照并校验待保存的正文区域；原始候选和材料保持不变。 */
import type { GpuGradingPreview, GpuReviewQuestion, GradingBox } from '@learna/contracts'
import { asRecord } from '../pipeline/unknown-record'

type StoredPreview = Omit<GpuGradingPreview, 'previewId' | 'revision' | 'confirmedReportId' | 'imageBase64' | 'originalImageUrl' | 'width' | 'height'>

function readBox(value: unknown): GradingBox {
  const record = asRecord(value)
  if (!record) {
    throw new Error('GPU_REVIEW_BOX_INVALID')
  }
  const { x, y, width, height } = record
  if (typeof x !== 'number' || typeof y !== 'number' || typeof width !== 'number' || typeof height !== 'number' ||
      ![x, y, width, height].every(Number.isFinite) || x < 0 || y < 0 || width <= 0 || height <= 0 ||
      x + width > 100.001 || y + height > 100.001) {
    throw new Error('GPU_REVIEW_BOX_INVALID')
  }
  return { x, y, width, height }
}

function readBoxes(value: unknown, allowEmpty: boolean, limit = 100): GradingBox[] {
  if (!Array.isArray(value) || (!allowEmpty && value.length === 0) || value.length > limit) {
    throw new Error('GPU_REVIEW_BOXES_INVALID')
  }
  return value.map(readBox)
}

function readText(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 500) {
    throw new Error('GPU_REVIEW_TEXT_INVALID')
  }
  return value
}

function readTexts(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 100) {
    throw new Error('GPU_REVIEW_TEXTS_INVALID')
  }
  return value.map(readText)
}

export function readStoredGpuPreview(value: unknown): StoredPreview {
  const record = asRecord(value)
  if (!record || record.status !== 'needs-review' || !Array.isArray(record.questions) ||
      !Array.isArray(record.associationSuggestions) || !Array.isArray(record.continuationSuggestions) ||
      record.questions.length > 200 || record.associationSuggestions.length > 200 ||
      record.continuationSuggestions.length > 200) {
    throw new Error('GPU_REVIEW_SNAPSHOT_INVALID')
  }
  return {
    status: 'needs-review',
    enhancementReasons: readTexts(record.enhancementReasons),
    reasons: readTexts(record.reasons),
    questions: record.questions.map((item) => {
      const question = asRecord(item)
      if (!question) {
        throw new Error('GPU_REVIEW_QUESTION_INVALID')
      }
      return { label: readText(question.label), regions: readBoxes(question.regions, false),
        materials: readBoxes(question.materials, true) }
    }),
    unassigned: readBoxes(record.unassigned, true, 1000),
    associationSuggestions: record.associationSuggestions.map((item) => {
      const suggestion = asRecord(item)
      if (!suggestion) {
        throw new Error('GPU_REVIEW_SUGGESTION_INVALID')
      }
      return { label: readText(suggestion.label), region: readBox(suggestion.region), reason: readText(suggestion.reason) }
    }),
    continuationSuggestions: record.continuationSuggestions.map((item) => {
      const suggestion = asRecord(item)
      if (!suggestion) {
        throw new Error('GPU_REVIEW_SUGGESTION_INVALID')
      }
      return { parentLabel: readText(suggestion.parentLabel), label: readText(suggestion.label),
        region: readBox(suggestion.region), reason: readText(suggestion.reason) }
    }),
  }
}

export function readDraftRegions(value: unknown, original: StoredPreview['questions']): GradingBox[][] {
  if (!Array.isArray(value) || value.length !== original.length) {
    throw new Error('GPU_REVIEW_DRAFT_INVALID')
  }
  return value.map((regions, index) => {
    const parsed = readBoxes(regions, false)
    if (parsed.length !== original[index]?.regions.length) {
      throw new Error('GPU_REVIEW_DRAFT_INVALID')
    }
    return parsed
  })
}

/** 只校验结构与坐标，不把人工草稿视为已确认的内容归属。 */
export function readDraftPlan(value: unknown): GpuReviewQuestion[] {
  // 预览允许保存密集题框；确认批改仍执行独立的题数上限。
  if (!Array.isArray(value) || value.length > 200) {
    throw new Error('GPU_REVIEW_DRAFT_INVALID')
  }
  return value.map((item) => {
    const question = asRecord(item)
    if (!question) {
      throw new Error('GPU_REVIEW_DRAFT_INVALID')
    }
    const label = readText(question.label).trim()
    if (!label) {
      throw new Error('GPU_REVIEW_DRAFT_INVALID')
    }
    const regions = readBoxes(question.regions, false)
    const materials = readBoxes(question.materials, true)
    if (regions.length + materials.length > 100) {
      throw new Error('GPU_REVIEW_DRAFT_INVALID')
    }
    return { label, regions, materials }
  })
}
