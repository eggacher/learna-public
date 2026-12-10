/**
 * 词条级听写取证工具（S26）：把「要听写什么」从板块正则里抽出来。
 *
 * 受约束的工具调用：调不调由意图决定、参数由代码填，模型不自由发挥（首版有意的取舍）。
 * 四态出参（WORDS / SECTIONS / NONE / UNAVAILABLE）照 ADR-0003 D5「如实记录」：
 * 取不到词、不是词表照片、依赖服务挂了是三件事，不能都折叠成「没找到」。
 *
 * 板块仍是有效入口：只在孩子明确点名词条时走词条级；只说板块仍回退现有板块词表（SECTIONS）。
 * 原话解析、照片判定这些纯规则在 dictation-rules.ts，这里只留要联网的编排。
 */
import type {
  DictatableKind,
  DictationWordCard,
  DictationWordSnapshot,
  MaterialEntryKind,
} from '@learna/contracts'
import type { MaterialSearchClient } from '../clients/material-search.client'
import type { PhotoDictationExtraction, PhotoDictationInput, PhotoDictationPort } from './photo-dictation.port'
import {
  WORD_LEVEL_SECTION_KEY,
  extractNamedWords,
  extractSectionQuery,
  isRepeatRequest,
  isWordListPhoto,
  photoWordCard,
  sectionTitleCoversWord,
} from './dictation-rules'
import { extractNamedChineseWords } from './chinese-named-words'

/** 上一次听写卡（同一会话最近一条带听写卡的小书童消息）：供「再听一遍」取回词条。 */
export type LastDictationCard = DictationWordCard

export interface DictationToolInput {
  childId: string
  /** 本轮孩子消息 id：拍照来源的幂等键与 entryId 合成都用它 */
  messageId: string
  text: string
  kind: DictatableKind | null
  image: PhotoDictationInput | null
  lastCard: LastDictationCard | null
}

/** 工具不可用的两种原因：话术要分清坏的是读图的模型还是资料库（S26 评审修正）。 */
export type DictationUnavailableReason = 'PHOTO_EXTRACT_UNAVAILABLE' | 'MATERIAL_SEARCH_UNAVAILABLE'

/** 工具四态：WORDS 可直接出确认卡；SECTIONS 回退现有板块流程。 */
export type DictationToolResult =
  | {
    status: 'WORDS'
    source: DictationWordCard['source']
    /** 幂等键的来源部分；勾选哈希由任务服务补 */
    sectionId: string
    sourceLabel: string
    kind: MaterialEntryKind | 'MIXED'
    words: DictationWordSnapshot[]
  }
  | { status: 'SECTIONS'; sectionQuery: string; kind?: DictatableKind }
  | { status: 'NONE'; reason: 'NO_QUERY' | 'NO_WORDS' | 'NOT_WORDLIST' }
  | { status: 'UNAVAILABLE'; reason: DictationUnavailableReason }

export interface DictationTool {
  /** 按意图取证（DICTATION）：照片 / 点名词 / 再说一遍 / 板块 */
  lookup(input: DictationToolInput): Promise<DictationToolResult>
  /**
   * 只发照片没说听写时探一下（拍板 1）：图上是词表才返回带 askFirst 的确认卡；
   * 不是词表、判不准、读图失败都返回 null——不问、不出卡。
   */
  probeImage(image: PhotoDictationInput, messageId: string): Promise<DictationWordCard | null>
}

export interface DictationToolDeps {
  materials: MaterialSearchClient
  photo: PhotoDictationPort
}

export function createDictationTool(deps: DictationToolDeps): DictationTool {
  return {
    async lookup(input) {
      // 1. 「再听一遍刚才那些词」：不重拍，直接取本会话最近一次听写卡（拍板 C）
      if (!input.image && isRepeatRequest(input.text) && input.lastCard && !extractSectionQuery(input.text)) {
        return wordsResultOfCard(input.lastCard)
      }

      // 2. 拍照来源（拍板 2）：视觉模型只抄词，不判断不补词
      if (input.image) {
        const extraction = await extractPhoto(deps.photo, input.image)
        if (!extraction) {
          return { status: 'UNAVAILABLE', reason: 'PHOTO_EXTRACT_UNAVAILABLE' }
        }
        if (!isWordListPhoto(extraction)) {
          return { status: 'NONE', reason: 'NOT_WORDLIST' }
        }
        const card = photoWordCard(extraction, input.messageId, input.kind)
        if (card.words.length === 0) {
          return { status: 'NONE', reason: 'NOT_WORDLIST' }
        }
        return wordsResultOfCard(card)
      }

      // 3. 既说了板块又带英文词：先分清英文词是点名的词条，还是板块标题里的主题词（Unit 4 At the weekend）
      const sectionQuery = extractSectionQuery(input.text)
      const namedWords = extractNamedWords(input.text)
      const namedWordsAreSectionTitle = sectionQuery !== null
        && namedWords.length > 0
        && (await sectionTitleCoversNamedWords(deps.materials, input, sectionQuery, namedWords))
      // 中文点名词（「听写 耸立 盘旋」）不会是英文板块标题里的主题词，不参与上面的判定
      const wordsToLookUp = [...(namedWordsAreSectionTitle ? [] : namedWords), ...extractNamedChineseWords(input.text)]
      if (wordsToLookUp.length > 0) {
        return lookupNamedWords(deps.materials, input, wordsToLookUp)
      }

      // 4. 只说板块：回退现有板块流程，词一个不少（ADR-0003 D4 不破）
      if (sectionQuery) {
        return { status: 'SECTIONS', sectionQuery, ...(input.kind ? { kind: input.kind } : {}) }
      }

      // 5. 什么都没说清：如实追问，不瞎猜
      return { status: 'NONE', reason: 'NO_QUERY' }
    },

    async probeImage(image, messageId) {
      const extraction = await extractPhoto(deps.photo, image)
      if (!extraction || !isWordListPhoto(extraction)) {
        return null
      }
      const card = photoWordCard(extraction, messageId, null, true)
      return card.words.length > 0 ? card : null
    },
  }
}

/** 词条卡进 WORDS 态：来源、幂等键的来源部分、来源说明、口径、词条原样带过去。 */
function wordsResultOfCard(card: DictationWordCard): DictationToolResult {
  return {
    status: 'WORDS',
    source: card.source,
    sectionId: card.sectionId,
    sourceLabel: card.sourceLabel,
    kind: card.kind,
    words: card.words,
  }
}

/** 提取失败不外抛：由工具翻译成 UNAVAILABLE，让话术如实说「暂时读不了」。 */
async function extractPhoto(
  photo: PhotoDictationPort,
  image: PhotoDictationInput,
): Promise<PhotoDictationExtraction | null> {
  try {
    return await photo.extract(image)
  } catch {
    return null
  }
}

/**
 * 既说了板块又带英文词时，这些英文词是不是板块标题里的主题词：
 * 板块候选里有一份的标题把它们全都包含，就按板块走。
 * 候选不带类型查：标题与类型无关，带了类型反而可能因为「这个单元没有句子」查空，把主题词误判成点名词。
 * 查不了也按板块走：板块流程同样会如实报「打不开」，不能因为分不清就把整板块听写悄悄缩成几个词。
 */
async function sectionTitleCoversNamedWords(
  materials: MaterialSearchClient,
  input: DictationToolInput,
  sectionQuery: string,
  namedWords: string[],
): Promise<boolean> {
  try {
    const { candidates } = await materials.dictationCandidates(input.childId, sectionQuery)
    return candidates.some((candidate) => namedWords.every((word) => sectionTitleCoversWord(candidate.sectionLabel, word)))
  } catch {
    return true
  }
}

/** 教辅来源：词条级检索；0 命中就是 NONE，服务挂了一律 UNAVAILABLE。 */
async function lookupNamedWords(
  materials: MaterialSearchClient,
  input: DictationToolInput,
  namedWords: string[],
): Promise<DictationToolResult> {
  try {
    const response = await materials.dictationWords(
      input.childId,
      namedWords.join(' '),
      input.kind ?? undefined,
    )
    if (response.words.length === 0) {
      return { status: 'NONE', reason: 'NO_WORDS' }
    }
    const titles = [...new Set(response.words.map((hit) => hit.materialTitle))]
    return {
      status: 'WORDS',
      source: 'MATERIAL',
      // 教辅词条级的来源键：勾选 entryId 的稳定哈希由任务服务补
      sectionId: WORD_LEVEL_SECTION_KEY,
      sourceLabel: titles.length === 1
        ? `来自《${titles[0]}》的 ${response.words.length} 个词`
        : `来自《${titles[0]}》等 ${titles.length} 份资料的 ${response.words.length} 个词`,
      kind: input.kind ?? 'MIXED',
      words: response.words.map((hit) => ({
        entryId: hit.entryId,
        word: hit.word,
        meaning: hit.meaning,
        ...(hit.kind ? { kind: hit.kind } : {}),
      })),
    }
  } catch {
    return { status: 'UNAVAILABLE', reason: 'MATERIAL_SEARCH_UNAVAILABLE' }
  }
}
