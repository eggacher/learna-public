/**
 * 结构化抽取端口（ADR-0003 D3）：OCR 只解决「图 → 文字」，
 * 从散乱文本里还原「资料标题 + 板块 + 五类条目」必须靠 LLM 语义抽取——
 * POINT 类无格式规律只能语义判断，WORD 类正则长尾静默出错比抽不出更危险。
 *
 * 输入是纯文本（数字 PDF 的文本层 / OCR 行文本），不含图片；抽取质量由
 * 「样张人工标注（快照）+ 确认页修改率（在线）」两层评价负责（评价体系）。
 */
import type { MaterialEntryKind, MaterialEntryPayload, MaterialSubject } from '@learna/contracts'

export const EXTRACTION = Symbol('MATERIAL_EXTRACTION')

/** 抽取草稿的一个板块：label 来自资料原文标题，entries 顺序保持原文。 */
export interface ExtractionDraftSection {
  label: string
  entries: { kind: MaterialEntryKind; payload: MaterialEntryPayload['data'] }[]
}

/** 抽取草稿：title 自动生成（列表标签），subject 抽取时顺手归类（UNKNOWN 允许）。 */
export interface ExtractionDraft {
  title: string
  subject: MaterialSubject
  sections: ExtractionDraftSection[]
}

export interface ExtractionInput {
  /** 待抽取的纯文本（已按阅读序重排） */
  text: string
  /** 可选提示：文件名/上传时选的学科，帮 LLM 定方向 */
  hint?: string
}

export interface ExtractionPort {
  /** 供应商标识（fake/openai:<model>），落日志便于排障与评测归因 */
  readonly provider: string
  extract(input: ExtractionInput): Promise<ExtractionDraft>
}

const SUBJECT_VALUES = new Set(['CHINESE', 'MATH', 'ENGLISH', 'UNKNOWN'])
const KIND_VALUES = new Set(['WORD', 'PHRASE', 'SENTENCE', 'POINT', 'PASSAGE'])

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** strict 手写校验：非空字符串（trim 后），不接受空白串。 */
export function requireString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`MATERIAL_EXTRACTION_BAD_RESPONSE: ${field} 必须是非空字符串`)
  }
  return value.trim()
}

export function optionalString(value: unknown, field: string): string | undefined {
  if (value === undefined || value === null || value === '') return undefined
  return requireString(value, field)
}

/**
 * 按 kind 逐类校验 payload 并收窄类型；字段缺失或类型不对一律抛 BAD_RESPONSE，
 * 绝不把半成品条目静默塞进草稿（确认页改不了没有的东西）。
 */
export function requireEntryPayload(kind: unknown, raw: unknown): { kind: MaterialEntryKind; payload: MaterialEntryPayload['data'] } {
  if (typeof kind !== 'string' || !KIND_VALUES.has(kind)) {
    throw new Error(`MATERIAL_EXTRACTION_BAD_RESPONSE: 未知条目类型 ${String(kind)}`)
  }
  if (!isRecord(raw)) throw new Error('MATERIAL_EXTRACTION_BAD_RESPONSE: payload 必须是对象')
  // 校验过后才收窄为字面量类型，switch 各分支的返回值由此对齐契约
  const kindValue = kind as MaterialEntryKind
  switch (kindValue) {
    case 'WORD':
      return {
        kind: kindValue,
        payload: { word: requireString(raw.word, 'word'), meaning: requireString(raw.meaning, 'meaning'), sentence: optionalString(raw.sentence, 'sentence') },
      }
    case 'PHRASE':
      return {
        kind: kindValue,
        payload: { phrase: requireString(raw.phrase, 'phrase'), meaning: requireString(raw.meaning, 'meaning') },
      }
    case 'SENTENCE':
      return {
        kind: kindValue,
        payload: { sentence: requireString(raw.sentence, 'sentence'), translation: requireString(raw.translation, 'translation') },
      }
    case 'POINT': {
      if (!Array.isArray(raw.points)) {
        throw new Error('MATERIAL_EXTRACTION_BAD_RESPONSE: points 必须是数组')
      }
      // 空白项过滤：OCR 空行、模型噪声空串不构成知识点（真机验收踩过：points[0] 空串
      // 让整份资料失败）；全空则抛条目级错误，由调用方按无效条目跳过
      const points = raw.points
        .filter((item): item is string => typeof item === 'string' && item.trim() !== '')
        .map((item) => item.trim())
      if (points.length === 0) {
        throw new Error('MATERIAL_EXTRACTION_BAD_RESPONSE: points 无有效内容')
      }
      return {
        kind: kindValue,
        payload: { heading: requireString(raw.heading, 'heading'), points },
      }
    }
    case 'PASSAGE':
      return {
        kind: kindValue,
        payload: {
          title: requireString(raw.title, 'title'),
          content: requireString(raw.content, 'content'),
          comment: optionalString(raw.comment, 'comment'),
        },
      }
  }
}

/** 草稿整体校验：title/subject/sections 结构与每个条目的 payload 都过一遍。 */
export function requireDraft(raw: unknown): ExtractionDraft {
  if (!isRecord(raw)) throw new Error('MATERIAL_EXTRACTION_BAD_RESPONSE: 响应必须是 JSON 对象')
  const subjectRaw = raw.subject
  if (typeof subjectRaw !== 'string' || !SUBJECT_VALUES.has(subjectRaw)) {
    throw new Error(`MATERIAL_EXTRACTION_BAD_RESPONSE: 未知学科 ${String(subjectRaw)}`)
  }
  if (!Array.isArray(raw.sections)) throw new Error('MATERIAL_EXTRACTION_BAD_RESPONSE: sections 必须是数组')
  const sections: ExtractionDraftSection[] = raw.sections.map((section, index) => {
    if (!isRecord(section)) throw new Error(`MATERIAL_EXTRACTION_BAD_RESPONSE: sections[${index}] 必须是对象`)
    // 只记录类型、不记录资料内容，以区分模型漏字段和返回错误类型。
    if (typeof section.label !== 'string') {
      const labelType = section.label === null ? 'null' : typeof section.label
      throw new Error(`MATERIAL_EXTRACTION_BAD_RESPONSE: sections[${index}].label 必须是非空字符串（类型：${labelType}）`)
    }
    // 为什么容错：目录页开头的资料模型偶尔产出空板块名，一个空 label 不该让整份资料失败
    const label = typeof section.label === 'string' && section.label.trim() === ''
      ? `未命名板块 ${index + 1}`
      : requireString(section.label, `sections[${index}].label`)
    if (!Array.isArray(section.entries)) {
      throw new Error(`MATERIAL_EXTRACTION_BAD_RESPONSE: sections[${index}].entries 必须是数组`)
    }
    const entries = section.entries.map((entry, entryIndex) => {
      if (!isRecord(entry)) throw new Error(`MATERIAL_EXTRACTION_BAD_RESPONSE: sections[${index}].entries[${entryIndex}] 必须是对象`)
      return requireEntryPayload(entry.kind, entry.payload)
    })
    return { label, entries }
  })
  return { title: requireString(raw.title, 'title'), subject: subjectRaw as MaterialSubject, sections }
}
