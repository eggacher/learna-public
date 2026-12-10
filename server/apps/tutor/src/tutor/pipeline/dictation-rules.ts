/**
 * 听写取证的纯规则（S13 D 步 / S26）：从孩子原话认出板块名、听写类型、点名的英文词条与「再听一遍」，
 * 以及词表照片的判定与落卡。全部是无 I/O 的函数，词条级取证工具与分档替身共用这一份口径。
 */
import type {
  DictatableKind,
  DictationCard,
  DictationWordCard,
} from '@learna/contracts'
import type { PhotoDictationExtraction } from './photo-dictation.port'

/** 词条级听写借用 sectionId 当幂等键时的教辅来源前缀：任务服务见到它，就按勾选的 entryId 补哈希。 */
export const WORD_LEVEL_SECTION_KEY = 'words:'

/** 低于这个置信度不判定为词表：宁可少一次入口，也不拿一道数学题问孩子要不要听写。 */
export const MIN_PHOTO_CONFIDENCE = 0.6

/** 「刚才那些词」的指代句式：只认本会话最近一次出的听写卡。分档替身据此判意图，取证工具据此取词。 */
export const REPEAT_PATTERNS = [/再听(一遍|一次)/, /刚才(那些|这些)?词/, /(这些|那些)词再听/]

/** 板块名（unit4 / Unit 4 / 第3课…）：命中的片段不当作要听写的英文单词。 */
const SECTION_PATTERN = /(?:unit|lesson|module)\s*\d+|第[一二三四五六七八九十\d]+[单元课讲]/gi

/** 不是词条本身的英文词：听写动作词与量词，避免被当成要听的单词。 */
const NON_WORD_TOKENS = new Set(['dictation', 'word', 'words', 'english', 'unit', 'lesson', 'module'])

/** 词条原文归一化：只用于比较与去重（大小写、首尾空白、连字符统一），不改孩子看到的原文。 */
export function normalizeWord(word: string): string {
  return word.normalize('NFKC').trim().toLowerCase().replace(/[\u2010-\u2015\u2212]/g, '-')
}

/** 从孩子原话提取板块名（unit4 / Unit 4 / 第3课…）；提不出返回 null。 */
export function extractSectionQuery(text: string): string | null {
  SECTION_PATTERN.lastIndex = 0
  const match = SECTION_PATTERN.exec(text)
  if (!match) {
    return null
  }
  return match[0]
}

/**
 * 从孩子原话提取听写类型：说了听单词/词组/句子就按那个口径取证，没说=null（混排全量）。
 * 顺序先长后短：「词组」「短语」要在「词」之前命中，否则会被「词」截走。
 */
export function extractDictationKind(text: string): DictatableKind | null {
  if (/词组|短语/.test(text)) {
    return 'PHRASE'
  }
  if (/句子|句型/.test(text)) {
    return 'SENTENCE'
  }
  if (/单词|词语/.test(text)) {
    return 'WORD'
  }
  return null
}

/**
 * 从原话提取孩子点名的英文词条（S26 拍板 B）：
 * 「听写 responsible 和 pollute」→ [responsible, pollute]；「听写 unit4 的 responsible」→ [responsible]。
 * 板块片段与听写动作词先剔掉，剩下的拉丁字母串才当成词条；只认英文，中文点名词见 chinese-named-words.ts。
 * 板块标题里的英文主题词（Unit 4 At the weekend）在这里也会被当成词条，由取证工具结合板块候选再分一次。
 */
export function extractNamedWords(text: string): string[] {
  const withoutSection = text.replace(SECTION_PATTERN, ' ')
  const withoutChinese = withoutSection.replace(/[\u4e00-\u9fff]/g, ' ')
  const tokens = withoutChinese.match(/[A-Za-z][A-Za-z'’-]*/g) ?? []
  const seen = new Set<string>()
  const words: string[] = []
  for (const token of tokens) {
    const normalized = normalizeWord(token)
    if (normalized.length < 2 || NON_WORD_TOKENS.has(normalized) || seen.has(normalized)) {
      continue
    }
    seen.add(normalized)
    words.push(token)
  }
  return words
}

/** 原话是不是「再听一遍刚才那些词」这类指代句；带没带板块名由调用方另判。 */
export function isRepeatRequest(text: string): boolean {
  return REPEAT_PATTERNS.some((pattern) => pattern.test(text))
}

/**
 * 板块标题是不是整个包含这个词：标题「Unit 4 At the weekend」算包含 at / the / weekend，
 * 不算只包含 week（整词比，不做子串——子串会把 week 和 weekend 当成一个词）。
 */
export function sectionTitleCoversWord(sectionLabel: string, word: string): boolean {
  const titleTokens = new Set(normalizeWord(sectionLabel).split(/[^a-z0-9]+/))
  return normalizeWord(word).split(/[^a-z0-9]+/).every((part) => titleTokens.has(part))
}

/**
 * 板块卡折算成词条卡（拍板 C：「再听一遍」也认板块卡，给全量）。
 * 幂等键必须换成词条级的 words:（任务服务按勾选补哈希），不能沿用真实板块 id——
 * 沿用的话，孩子取消几个词再点开始，会被没听完的整板块任务顶替；
 * 反过来，少词的子集任务落库后，下次「听写 unit4」会命中它，整板块听写就少了词（ADR-0003 D4）。
 */
export function wordCardFromSectionCard(card: DictationCard): DictationWordCard {
  return {
    source: 'MATERIAL',
    sectionId: WORD_LEVEL_SECTION_KEY,
    sourceLabel: `《${card.materialTitle}》的 ${card.sectionLabel}`,
    kind: card.kind,
    words: card.words,
  }
}

/** 词表照片的判定：模型说像、置信度过线、确实抄出了词，三条都满足才算（替身与真实模型同一口径）。 */
export function isWordListPhoto(extraction: PhotoDictationExtraction): boolean {
  return extraction.looksLikeWordList && extraction.confidence >= MIN_PHOTO_CONFIDENCE && extraction.words.length > 0
}

/**
 * 拍照词条落卡（S26 拍板 2、4）：entryId 用「孩子消息 id + 序号」合成（唯一且幂等），不落 material 库；
 * 一页词全带上、不截断，所以这里不套 limit。DICTATION 取证与只发照片的探词共用这一个构造，
 * 卡面来源说明与幂等键（photo:<消息 id>，勾选哈希由任务服务补）只写一处。
 * 视觉模型只抄词、不分类型：孩子没说类型时卡面按混排，逐条词条按单词落快照。
 */
export function photoWordCard(
  extraction: PhotoDictationExtraction,
  messageId: string,
  kind: DictatableKind | null,
  askFirst = false,
): DictationWordCard {
  const seen = new Map<string, { word: string; meaning: string }>()
  for (const item of extraction.words) {
    const word = item.word.trim()
    const key = normalizeWord(word)
    if (!key) {
      continue
    }
    const meaning = item.meaning.trim()
    const existing = seen.get(key)
    if (existing) {
      if (!existing.meaning && meaning) {
        existing.meaning = meaning
      }
      continue
    }
    seen.set(key, { word, meaning })
  }
  const deduped = [...seen.values()]
  return {
    source: 'PHOTO',
    sectionId: `photo:${messageId}`,
    sourceLabel: `这张照片里的 ${deduped.length} 个词`,
    kind: kind ?? 'MIXED',
    words: deduped.map((item, index) => ({
      entryId: `photo:${messageId}:${index + 1}`,
      word: item.word,
      meaning: item.meaning,
      kind: kind ?? 'WORD',
    })),
    ...(askFirst ? { askFirst: true } : {}),
  }
}
