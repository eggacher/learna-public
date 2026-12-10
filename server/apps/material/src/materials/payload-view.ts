/**
 * 词条 payload 的出口窄化：DB 里 payload 是 jsonb（Prisma.JsonValue），
 * 契约要求按 kind 判别的 data 形态。数据由本服务抽取落库（可信），
 * 但出口仍逐字段校验：字段缺失/类型漂移时降级为空串/丢弃可选字段，
 * 不让一条脏数据挂掉整份详情页。
 */
import type { MaterialEntryKind, MaterialEntryPayload } from '@learna/contracts'
import type { Prisma } from '../generated/client'

type EntryData = MaterialEntryPayload['data']

const str = (value: unknown): string => (typeof value === 'string' ? value : '')

export function toEntryData(kind: MaterialEntryKind, raw: Prisma.JsonValue): EntryData {
  const json = typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? raw : {}
  const record = json as Record<string, unknown>
  switch (kind) {
    case 'WORD': {
      const data: MaterialEntryPayload & { kind: 'WORD' } = { kind, data: { word: str(record.word), meaning: str(record.meaning) } }
      if (typeof record.sentence === 'string' && record.sentence !== '') data.data.sentence = record.sentence
      return data.data
    }
    case 'PHRASE':
      return { phrase: str(record.phrase), meaning: str(record.meaning) }
    case 'SENTENCE':
      return { sentence: str(record.sentence), translation: str(record.translation) }
    case 'POINT': {
      const points = Array.isArray(record.points) ? record.points.filter((item): item is string => typeof item === 'string') : []
      return { heading: str(record.heading), points }
    }
    case 'PASSAGE': {
      const data: MaterialEntryPayload & { kind: 'PASSAGE' } = { kind, data: { title: str(record.title), content: str(record.content) } }
      if (typeof record.comment === 'string' && record.comment !== '') data.data.comment = record.comment
      return data.data
    }
  }
}

/** 词条 payload 入库前的 JSON 化：LLM 校验产出已是纯 JSON 对象，走一次序列化
 * 消除判别类型的 index signature 差异（Prisma.InputJsonValue 要求）。 */
export function toInputJson(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue
}
