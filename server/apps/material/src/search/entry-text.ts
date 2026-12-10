/**
 * 条目 → 可读文本（检索 excerpt 与向量输入同源）：
 * - WORD/PHRASE/SENTENCE/POINT 一个条目一条 chunk（词条级，听写词表也按条目级取）；
 * - PASSAGE 按段落切多条（拍板：整段一条入库、按段落切块向量化），段号随 chunkIndex。
 * payload 已过 toEntryData 窄化，这里只做纯拼接。
 */
import type { MaterialEntryKind, MaterialEntryPayload } from '@learna/contracts'

export interface EntryChunk {
  /** 条目内序号（非篇章恒 0；篇章按段落递增） */
  chunkIndex: number
  text: string
}

type EntryData = MaterialEntryPayload['data']

export function entryChunksOf(kind: MaterialEntryKind, data: EntryData): EntryChunk[] {
  // 包装成判别对象让 switch 窄化 data（kind 与 data 在调用点已同步）
  const payload = { kind, data } as MaterialEntryPayload
  switch (payload.kind) {
    case 'WORD': {
      const parts = [payload.data.word, payload.data.meaning]
      if (payload.data.sentence) parts.push(payload.data.sentence)
      return [chunk(0, parts)]
    }
    case 'PHRASE':
      return [chunk(0, [payload.data.phrase, payload.data.meaning])]
    case 'SENTENCE':
      return [chunk(0, [payload.data.sentence, payload.data.translation])]
    case 'POINT':
      return [chunk(0, [payload.data.heading, ...payload.data.points])]
    case 'PASSAGE': {
      const heading = payload.data.title ? `${payload.data.title}` : ''
      // 按空行/换行切自然段；老文档可能整段无换行，整段作一块兜底
      const paragraphs = payload.data.content
        .split(/\n{2,}|\r\n{2,}/)
        .map((paragraph) => paragraph.trim())
        .filter((paragraph) => paragraph !== '')
      const body = paragraphs.length > 0 ? paragraphs : [payload.data.content]
      return body.map((paragraph, index) => chunk(index, heading ? [heading, paragraph] : [paragraph]))
    }
  }
}

function chunk(chunkIndex: number, parts: string[]): EntryChunk {
  return { chunkIndex, text: parts.filter((part) => part !== '').join('：') }
}

/** 检索引用展示用 excerpt：取 chunk 原文截断，不让引用把对话撑爆。 */
export function excerptOf(text: string, maxLen = 120): string {
  return text.length <= maxLen ? text : `${text.slice(0, maxLen)}…`
}

export function kindOf(kind: string): MaterialEntryKind {
  return kind as MaterialEntryKind
}
