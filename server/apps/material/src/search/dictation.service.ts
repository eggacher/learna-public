/**
 * 听写词表服务（D 步）：section+kind 两级精确过滤，词表全量返回不截断。
 *
 * 为什么不走向量检索：听写漏词是事故级错误（孩子以为听完了 12 个其实只听到 10 个），
 * 向量天生 top-K 截断不保证完备；板块名匹配用规范化后的精确相等。
 * 跨学期同名板块（七上/七下都有 Unit 4）按资料确认时间倒序给候选，
 * 歧义由 tutor 的确认卡片收敛（最近确认优先 + 可「换一份」）。
 */
import { Injectable, NotFoundException } from '@nestjs/common'
import type {
  DictatableKind,
  DictationCandidate,
  DictationCandidatesResponse,
  DictationWord,
  DictationWordHit,
  DictationWordlistResponse,
  DictationWordsResponse,
  MaterialEntryKind,
} from '@learna/contracts'
import { PrismaService } from '../prisma/prisma.module'
import { ProblemError } from '@server/http'

/** 可听写的三类：词条有明确的「照着写出来」的目标文本；POINT/PASSAGE 不是听写材料。 */
const DICTATABLE_KINDS: MaterialEntryKind[] = ['WORD', 'PHRASE', 'SENTENCE']

/**
 * 词条原文规范化（S26）：NFKC + 去首尾空白 + 小写 + 连字符统一。
 * 去重与幂等哈希共用这一个口径，避免「Apple」和「apple」被当成两个词。
 */
export function normalizeDictationWord(word: string): string {
  return word.normalize('NFKC').trim().toLowerCase().replace(/[\u2010-\u2015\u2212]/g, '-')
}

/** 检索查询分词：孩子说「responsible 和 pollute」时拆成两个词，各自匹配。 */
export function splitDictationQuery(query: string): string[] {
  return query
    .split(/[\s,，、;；和及与]+/)
    .map(normalizeDictationWord)
    .filter((token) => token.length >= 2)
}

/** 待匹配的词条：归一化原文 + 原始的词与释义。 */
export interface DictationSearchableEntry {
  wordKey: string
  word: string
  meaning: string
}

/** 拉丁词的「词内字符」：字母、数字、撇号、连字符；其余都算词界。 */
const WORD_CHARACTER = "a-z0-9'’-"

/**
 * 查询词 → 词条命中判定（S26）。拉丁词（app、unit4）有明确的词界，只在词条原文里按整词匹配：
 * 整词相等，或在词组、句子里作为一个完整的词出现（go to school 命中 school）。
 * 不做子串包含——否则 app 会带出 apple、week 带出 weekend，正是这里不走向量 top-K 要避免的「长得像但不是」。
 * 中文这类没有词界的查询词，仍按「词 + 释义」文本包含匹配。
 */
export function makeDictationTokenMatcher(token: string): (entry: DictationSearchableEntry) => boolean {
  if (!new RegExp(`^[${WORD_CHARACTER}]+$`).test(token)) {
    return (entry) => `${entry.word}\n${entry.meaning}`.toLowerCase().includes(token)
  }
  const wholeWord = new RegExp(`(^|[^${WORD_CHARACTER}])${token}($|[^${WORD_CHARACTER}])`)
  return (entry) => entry.wordKey === token || wholeWord.test(entry.wordKey)
}

/** 板块名规范化：大小写、空白、常见分隔符全抹掉（Unit 4 / unit4 / unit-4 等价）。 */
export function normalizeSectionLabel(label: string): string {
  return label.trim().toLowerCase().replace(/[\s\-_·、.]+/g, '')
}

export function parseDictationKind(kind: string | undefined): MaterialEntryKind {
  const value = (kind ?? 'WORD').toUpperCase() as MaterialEntryKind
  if (!DICTATABLE_KINDS.includes(value)) {
    throw new ProblemError(400, 'MATERIAL_DICTATION_KIND_INVALID', `不可听写的类型：${kind}`)
  }
  return value
}

/** 可选 kind（S14）：不传=混排（全部可听写类型），传了仍精确过滤。 */
export function parseOptionalDictationKind(kind: string | undefined): MaterialEntryKind | undefined {
  if (kind === undefined || kind === '') {
    return undefined
  }
  return parseDictationKind(kind)
}

@Injectable()
export class DictationService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * 词条级检索（S26）：按孩子已确认教辅里的词条原文做精确 + 关键词匹配，
   * 返回词条级命中。**不走向量 top-K**：听写要确定的词，相似度会带进「长得像但不对」的词。
   * 跨资料命中同一个词只出一条，释义与出处取最近确认的那份。
   */
  async searchWords(
    childId: string,
    query: string,
    kind: MaterialEntryKind | undefined,
    limit = 20,
  ): Promise<DictationWordsResponse> {
    const matchers = splitDictationQuery(query).map(makeDictationTokenMatcher)
    const cappedLimit = Math.min(Math.max(limit, 1), 50)
    if (matchers.length === 0) {
      return { query, kind: kind ?? 'MIXED', words: [] }
    }

    const entries = await this.prisma.materialEntry.findMany({
      where: {
        material: { childId, status: 'CONFIRMED' },
        kind: kind ?? { in: DICTATABLE_KINDS },
      },
      include: {
        section: { select: { id: true, label: true } },
        material: { select: { id: true, title: true, confirmedAt: true } },
      },
      orderBy: [{ material: { confirmedAt: 'desc' } }, { order: 'asc' }],
    })

    // 最近的资料先入表：同词去重时保留第一份（即最近确认的那份）
    const byWord = new Map<string, DictationWordHit>()
    for (const entry of entries) {
      const extracted = extractDictationWord(entry.kind as MaterialEntryKind, entry.payload)
      const wordKey = normalizeDictationWord(extracted.word)
      if (wordKey === '') {
        continue
      }
      const matched = matchers.some((matches) => matches({ wordKey, word: extracted.word, meaning: extracted.meaning }))
      if (!matched) {
        continue
      }
      const existing = byWord.get(wordKey)
      if (existing) {
        // 释义缺失时才允许用另一份资料补上，不覆盖最近确认的释义
        if (!existing.meaning && extracted.meaning) {
          existing.meaning = extracted.meaning
        }
        continue
      }
      byWord.set(wordKey, {
        entryId: entry.id,
        materialId: entry.material.id,
        materialTitle: entry.material.title,
        sectionId: entry.section.id,
        sectionLabel: entry.section.label,
        word: extracted.word,
        meaning: extracted.meaning,
        kind: entry.kind as DictatableKind,
      })
      if (byWord.size >= cappedLimit) {
        break
      }
    }

    return { query, kind: kind ?? 'MIXED', words: [...byWord.values()] }
  }

  /**
   * 候选列表：确认过的资料 + 规范化板块名前缀匹配 + 有可听写词条，按确认时间倒序。
   * 前缀而非全等：板块 label 常带单元主题（「Unit 4 At the weekend」），孩子只说「unit4」；
   * 多个候选（unit1..unit9 都前缀命中「unit」）全部列出，歧义交给确认卡片收敛。
   * kind 不传=混排（任一可听写词条即可入选，entryCount 数全部可听写），传了精确过滤（S14 与词表同口径）。
   */
  async listCandidates(
    childId: string,
    sectionLabel: string,
    kind: MaterialEntryKind | undefined,
  ): Promise<DictationCandidatesResponse> {
    const normalized = normalizeSectionLabel(sectionLabel)
    // 混排时按「任一可听写词条」筛板块与计数，与词表的 DICTATABLE_KINDS 口径一致
    const entryFilter = kind ?? { in: DICTATABLE_KINDS }
    const sections = await this.prisma.materialSection.findMany({
      where: {
        material: { childId, status: 'CONFIRMED' },
        entries: { some: { kind: entryFilter } },
      },
      include: { material: { select: { id: true, title: true, confirmedAt: true } } },
    })
    const candidates: DictationCandidate[] = sections
      .filter(
        (section) =>
          section.material.confirmedAt &&
          normalizeSectionLabel(section.label).startsWith(normalized),
      )
      .map((section) => ({
        materialId: section.material.id,
        materialTitle: section.material.title,
        sectionId: section.id,
        sectionLabel: section.label,
        entryCount: 0,
        confirmedAt: section.material.confirmedAt!.toISOString(),
      }))
      .sort((a, b) => (a.confirmedAt < b.confirmedAt ? 1 : -1))

    // entryCount 单独数：include 里计数会把不同 kind 的词条都算进去
    const withCounts = await Promise.all(
      candidates.map(async (candidate) => {
        const entryCount = await this.prisma.materialEntry.count({
          where: { sectionId: candidate.sectionId, kind: entryFilter },
        })
        return { ...candidate, entryCount }
      }),
    )
    return { query: sectionLabel, kind: kind ?? 'MIXED', candidates: withCounts }
  }

  /** 词表快照（S14）：kind 不传=混排全量，一条不漏；板块不属于该孩子（或未确认）一律 404。 */
  async getWordlist(
    childId: string,
    sectionId: string,
    kind: MaterialEntryKind | undefined,
  ): Promise<DictationWordlistResponse> {
    const section = await this.prisma.materialSection.findFirst({
      where: { id: sectionId, material: { childId, status: 'CONFIRMED' } },
      include: { material: { select: { id: true, title: true } } },
    })
    if (!section) {
      throw new NotFoundException('听写板块不存在或还没确认入库')
    }
    const entries = await this.prisma.materialEntry.findMany({
      where: { sectionId, kind: kind ?? { in: DICTATABLE_KINDS } },
      orderBy: { order: 'asc' },
    })
    const words: DictationWord[] = entries.map((entry) => {
      const payload = extractDictationWord(entry.kind as MaterialEntryKind, entry.payload)
      // where 已限定可听写类型，这里收窄给快照用
      return { entryId: entry.id, kind: entry.kind as DictatableKind, ...payload }
    })
    return {
      sectionId,
      sectionLabel: section.label,
      materialId: section.material.id,
      materialTitle: section.material.title,
      kind: kind ?? 'MIXED',
      words,
    }
  }
}

/** payload 里「照着写」与「判分对照」的字段：WORD→word/meaning，PHRASE→phrase，SENTENCE→sentence/translation。 */
function extractDictationWord(kind: MaterialEntryKind, payload: unknown): { word: string; meaning: string } {
  const data = payload as Record<string, unknown>
  if (kind === 'WORD') {
    return { word: String(data.word), meaning: String(data.meaning) }
  }
  if (kind === 'PHRASE') {
    return { word: String(data.phrase), meaning: String(data.meaning) }
  }
  return { word: String(data.sentence), meaning: String(data.translation) }
}
