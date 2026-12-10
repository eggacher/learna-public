/**
 * 词条级听写取证工具的单测（S26）：四态出参、点名取词、拍照提取、再说一遍、板块回退。
 *
 * 为什么单测：工具的分支是「怎样的图/话该出什么卡」的确定性判断，
 * 走真实模型不可复现；集成测试只覆盖经 gateway 的成功路径。
 */
import { describe, expect, it, vi } from 'vitest'
import type { DictationCandidate } from '@learna/contracts'
import type { PhotoDictationExtraction, PhotoDictationPort } from '../src/tutor/pipeline/photo-dictation.port'
import type { MaterialSearchClient } from '../src/tutor/clients/material-search.client'
import { extractNamedChineseWords } from '../src/tutor/pipeline/chinese-named-words'
import { createDictationTool } from '../src/tutor/pipeline/dictation-tool'
import {
  extractDictationKind,
  extractNamedWords,
  extractSectionQuery,
  sectionTitleCoversWord,
  wordCardFromSectionCard,
} from '../src/tutor/pipeline/dictation-rules'
import { FAKE_WORDLIST_MARKER } from '../src/tutor/pipeline/providers/fake-photo-dictation'

const IMAGE = { mimeType: 'image/png', base64: 'aGVsbG8=' }
/** 词表照片：字节里带替身认得的标记，替身提取器据此返回确定的词条。 */
const WORDLIST_IMAGE = {
  mimeType: 'image/png',
  base64: Buffer.concat([Buffer.from('png'), Buffer.from(FAKE_WORDLIST_MARKER)]).toString('base64'),
}

function photoReturning(extraction: Partial<PhotoDictationExtraction>, shouldThrow = false): PhotoDictationPort {
  return {
    async extract() {
      if (shouldThrow) {
      throw new Error('模型超时')
    }
      return { looksLikeWordList: false, confidence: 0, words: [], ...extraction }
    },
  }
}

function materialsWith(overrides: {
  dictationWords?: MaterialSearchClient['dictationWords']
  dictationCandidates?: MaterialSearchClient['dictationCandidates']
}): MaterialSearchClient {
  return {
    dictationWords: overrides.dictationWords ?? (async () => ({ query: '', kind: 'MIXED', words: [] })),
    dictationCandidates: overrides.dictationCandidates ?? vi.fn(),
    search: vi.fn(),
    dictationWordlist: vi.fn(),
  } as unknown as MaterialSearchClient
}

function toolWith(options: {
  photo?: PhotoDictationPort
  materials?: MaterialSearchClient
} = {}) {
  return createDictationTool({
    materials: options.materials ?? materialsWith({}),
    photo: options.photo ?? photoReturning({ looksLikeWordList: false, confidence: 0, words: [] }),
  })
}

const baseLookup = {
  childId: 'child_1',
  messageId: 'msg_1',
  text: '',
  kind: null,
  image: null,
  lastCard: null,
}

describe('S26 听写工具 · 原话解析', () => {
  it('点名具体词：听写 responsible 和 pollute', () => {
    expect(extractNamedWords('听写 responsible 和 pollute')).toEqual(['responsible', 'pollute'])
  })

  it('既说板块又点名词：只取点名的词，板块片段不当作词', () => {
    expect(extractNamedWords('听写 unit4 的 responsible')).toEqual(['responsible'])
    expect(extractSectionQuery('听写 unit4 的 responsible')).toBe('unit4')
  })

  it('只说类型不点名词：没有点名词条', () => {
    expect(extractNamedWords('听写这些单词')).toEqual([])
    expect(extractNamedWords('帮我听写')).toEqual([])
  })

  it('听写类型口径与 S14 一致', () => {
    expect(extractDictationKind('听写 unit4 的词组')).toBe('PHRASE')
    expect(extractDictationKind('听写 unit4 的句子')).toBe('SENTENCE')
    expect(extractDictationKind('听写 unit4 的单词')).toBe('WORD')
    expect(extractDictationKind('听写 unit4')).toBeNull()
  })

  it('板块标题整词包含：Unit 4 At the weekend 算包含 at / the / weekend，不算只含 week', () => {
    expect(sectionTitleCoversWord('Unit 4 At the weekend', 'At')).toBe(true)
    expect(sectionTitleCoversWord('Unit 4 At the weekend', 'weekend')).toBe(true)
    expect(sectionTitleCoversWord('Unit 4 At the weekend', 'week')).toBe(false)
    expect(sectionTitleCoversWord('Unit 4 At the weekend', 'responsible')).toBe(false)
  })
})

describe('中文点名词（2026-12-06 拍板按分隔符切）', () => {
  it.each([
    ['听写 耸立 盘旋', ['耸立', '盘旋']],
    ['帮我听写耸立、盘旋', ['耸立', '盘旋']],
    ['听写：耸立，盘旋，平整吧', ['耸立', '盘旋', '平整']],
    ['听写耸立和盘旋', ['耸立', '盘旋']],
    ['听写 和蔼 及时', ['和蔼', '及时']],
    ['听写第三课 耸立 盘旋', ['耸立', '盘旋']],
  ])('%s → %j', (text, words) => {
    expect(extractNamedChineseWords(text)).toEqual(words)
  })

  it.each([
    '听写耸立盘旋',
    '帮我听写这些词语',
    '帮我听写第三课的词语',
    '老师让我们听写，帮我准备一下',
    '听写 responsible 和 pollute 这两个词',
    '再听一遍刚才那些词',
    '这个词怎么写',
    '听写 unit4 的单词',
    '听写 Unit 4 At the weekend 的单词',
    '听写第三课的句子',
  ])('不切：%s', (text) => {
    expect(extractNamedChineseWords(text)).toEqual([])
  })
})

describe('S26 听写工具 · 四态', () => {
  it('点名词命中教辅词条：WORDS，来源键 words:，跨资料一个词只出一次', async () => {
    const dictationWords = vi.fn(async () => ({
      query: 'responsible pollute',
      kind: 'MIXED' as const,
      words: [
        { entryId: 'e1', materialId: 'm1', materialTitle: '七下英语', sectionId: 's1', sectionLabel: 'Unit 4', word: 'responsible', meaning: '负责的', kind: 'WORD' as const },
        { entryId: 'e2', materialId: 'm2', materialTitle: '七上英语', sectionId: 's2', sectionLabel: 'Unit 1', word: 'pollute', meaning: '污染', kind: 'WORD' as const },
      ],
    }))
    const result = await toolWith({ materials: materialsWith({ dictationWords }) }).lookup({
      ...baseLookup,
      text: '听写 responsible 和 pollute',
    })
    expect(result.status).toBe('WORDS')
    if (result.status !== 'WORDS') return
    expect(result.source).toBe('MATERIAL')
    expect(result.sectionId).toBe('words:')
    expect(result.words.map((word) => word.word)).toEqual(['responsible', 'pollute'])
    expect(dictationWords).toHaveBeenCalledWith('child_1', 'responsible pollute', undefined)
  })

  it('中文点名词按词条级检索，不再追问哪一课', async () => {
    const dictationWords = vi.fn(async () => ({ query: '耸立 盘旋', kind: 'MIXED' as const, words: [] }))
    const result = await toolWith({ materials: materialsWith({ dictationWords }) }).lookup({ ...baseLookup, text: '听写 耸立 盘旋' })
    expect(dictationWords).toHaveBeenCalledWith('child_1', '耸立 盘旋', undefined)
    expect(result).toEqual({ status: 'NONE', reason: 'NO_WORDS' })
  })

  it('点名词但教辅里没有：NONE（不是服务不可用）', async () => {
    const result = await toolWith({}).lookup({ ...baseLookup, text: '听写 responsible' })
    expect(result.status).toBe('NONE')
    if (result.status === 'NONE') expect(result.reason).toBe('NO_WORDS')
  })

  it('教辅服务挂了：UNAVAILABLE，不谎报没找到', async () => {
    const result = await toolWith({
      materials: materialsWith({ dictationWords: async () => { throw new Error('connect ECONNREFUSED') } }),
    }).lookup({ ...baseLookup, text: '听写 responsible' })
    // 原因要带出去：话术据此说「资料库打不开」
    expect(result).toEqual({ status: 'UNAVAILABLE', reason: 'MATERIAL_SEARCH_UNAVAILABLE' })
  })

  it('拍照取证：词表照片 → WORDS（来源 PHOTO），entryId 用消息 id 合成，重复词去重保序', async () => {
    const result = await toolWith({
      photo: photoReturning({
        looksLikeWordList: true,
        confidence: 0.9,
        words: [
          { word: 'apple', meaning: '' },
          { word: 'banana', meaning: '' },
          { word: 'Apple', meaning: '苹果' },
        ],
      }),
    }).lookup({ ...baseLookup, image: WORDLIST_IMAGE, kind: 'WORD' })
    expect(result.status).toBe('WORDS')
    if (result.status !== 'WORDS') return
    expect(result.source).toBe('PHOTO')
    expect(result.sectionId).toBe('photo:msg_1')
    expect(result.sourceLabel).toContain('这张照片里的 2 个词')
    expect(result.words).toEqual([
      { entryId: 'photo:msg_1:1', word: 'apple', meaning: '苹果', kind: 'WORD' },
      { entryId: 'photo:msg_1:2', word: 'banana', meaning: '', kind: 'WORD' },
    ])
  })

  it('拍照但不是词表：NONE(NOT_WORDLIST)，不编词', async () => {
    const result = await toolWith({
      photo: photoReturning({ looksLikeWordList: false, confidence: 0.2, words: [] }),
    }).lookup({ ...baseLookup, image: IMAGE })
    expect(result.status).toBe('NONE')
    if (result.status === 'NONE') expect(result.reason).toBe('NOT_WORDLIST')
  })

  it('置信度不够也当不是词表：宁可少一次入口', async () => {
    const result = await toolWith({
      photo: photoReturning({ looksLikeWordList: true, confidence: 0.3, words: [{ word: 'apple', meaning: '' }] }),
    }).lookup({ ...baseLookup, image: IMAGE })
    expect(result.status).toBe('NONE')
  })

  it('提取适配器失败：UNAVAILABLE', async () => {
    const result = await toolWith({ photo: photoReturning({}, true) }).lookup({ ...baseLookup, image: IMAGE })
    // 原因要带出去：话术据此说「照片暂时读不出来」，不说成资料库打不开
    expect(result).toEqual({ status: 'UNAVAILABLE', reason: 'PHOTO_EXTRACT_UNAVAILABLE' })
  })

  it('只说板块：SECTIONS 回退现有板块流程', async () => {
    const result = await toolWith({}).lookup({ ...baseLookup, text: '听写 unit4 的单词', kind: 'WORD' })
    expect(result).toEqual({ status: 'SECTIONS', sectionQuery: 'unit4', kind: 'WORD' })
  })

  it('什么都没说清：NONE(NO_QUERY)，由生成端追问', async () => {
    const result = await toolWith({}).lookup({ ...baseLookup, text: '帮我听写' })
    expect(result.status).toBe('NONE')
    if (result.status === 'NONE') expect(result.reason).toBe('NO_QUERY')
  })
})

describe('S26 听写工具 · 再听一遍', () => {
  const lastCard = {
    source: 'PHOTO' as const,
    sectionId: 'photo:old_msg',
    sourceLabel: '这张照片里的 2 个词',
    kind: 'WORD' as const,
    words: [
      { entryId: 'photo:old_msg:1', word: 'apple', meaning: '苹果', kind: 'WORD' as const },
      { entryId: 'photo:old_msg:2', word: 'banana', meaning: '香蕉', kind: 'WORD' as const },
    ],
  }

  it('「再听一遍刚才那些词」：不重拍，取最近一次听写卡的全量词条', async () => {
    const result = await toolWith({}).lookup({ ...baseLookup, text: '再听一遍刚才那些词', lastCard })
    expect(result.status).toBe('WORDS')
    if (result.status !== 'WORDS') return
    expect(result.sectionId).toBe('photo:old_msg')
    expect(result.words).toEqual(lastCard.words)
  })

  it('没有上一次听写卡：如实追问，不瞎猜', async () => {
    const result = await toolWith({}).lookup({ ...baseLookup, text: '再听一遍刚才那些词' })
    expect(result.status).toBe('NONE')
  })

  it('「再听一遍 unit4」：仍按板块走，不拿旧卡顶替', async () => {
    const result = await toolWith({}).lookup({ ...baseLookup, text: '再听一遍 unit4', lastCard })
    expect(result.status).toBe('SECTIONS')
  })
})

describe('S26 听写工具 · 既说了板块又带英文词', () => {
  const weekendUnit: DictationCandidate = {
    materialId: 'mat1',
    materialTitle: '七下英语',
    sectionId: 'sec1',
    sectionLabel: 'Unit 4 At the weekend',
    entryCount: 4,
    confirmedAt: '2026-11-10T00:00:00Z',
  }
  /** 候选接口的替身：固定回这几份板块。 */
  const candidatesWith =
    (...candidates: DictationCandidate[]): MaterialSearchClient['dictationCandidates'] =>
    async () => ({ query: '', kind: 'MIXED', candidates })
  const responsibleHit = {
    query: 'responsible',
    kind: 'MIXED' as const,
    words: [
      { entryId: 'e1', materialId: 'mat2', materialTitle: '七上英语', sectionId: 'sec2', sectionLabel: 'Unit 1', word: 'responsible', meaning: '负责的', kind: 'WORD' as const },
    ],
  }

  it('板块标题里的英文主题词（Unit 4 At the weekend）不是点名词：按板块走，不查词条', async () => {
    const dictationWords = vi.fn(async () => responsibleHit)
    const result = await toolWith({
      materials: materialsWith({ dictationCandidates: candidatesWith(weekendUnit), dictationWords }),
    }).lookup({ ...baseLookup, text: '听写 Unit 4 At the weekend 的单词', kind: 'WORD' })
    expect(result).toEqual({ status: 'SECTIONS', sectionQuery: 'Unit 4', kind: 'WORD' })
    expect(dictationWords).not.toHaveBeenCalled()
  })

  it('标题不含这些词：仍是点名的词条，不出整板块（拍板 B）', async () => {
    const result = await toolWith({
      materials: materialsWith({ dictationCandidates: candidatesWith(weekendUnit), dictationWords: async () => responsibleHit }),
    }).lookup({ ...baseLookup, text: '听写 unit4 的 responsible' })
    expect(result.status).toBe('WORDS')
    if (result.status !== 'WORDS') return
    expect(result.words.map((word) => word.word)).toEqual(['responsible'])
  })

  it('英文词只有一部分在标题里：不算标题，仍按点名走', async () => {
    const dictationWords = vi.fn(async () => responsibleHit)
    await toolWith({
      materials: materialsWith({ dictationCandidates: candidatesWith(weekendUnit), dictationWords }),
    }).lookup({ ...baseLookup, text: '听写 Unit 4 weekend responsible' })
    expect(dictationWords).toHaveBeenCalledWith('child_1', 'weekend responsible', undefined)
  })

  it('板块在资料库里没有：点名的词照常按词条取证', async () => {
    const result = await toolWith({
      materials: materialsWith({ dictationCandidates: candidatesWith(), dictationWords: async () => responsibleHit }),
    }).lookup({ ...baseLookup, text: '听写 unit9 的 responsible' })
    expect(result.status).toBe('WORDS')
  })

  it('候选接口查不了：分不清就按板块走，由板块流程如实说打不开', async () => {
    const dictationWords = vi.fn(async () => responsibleHit)
    const result = await toolWith({
      materials: materialsWith({ dictationCandidates: async () => { throw new Error('connect ECONNREFUSED') }, dictationWords }),
    }).lookup({ ...baseLookup, text: '听写 Unit 4 At the weekend 的单词' })
    expect(result).toEqual({ status: 'SECTIONS', sectionQuery: 'Unit 4' })
    expect(dictationWords).not.toHaveBeenCalled()
  })
})

describe('S26 板块卡折算成词条卡（拍板 C：「再听一遍」也认板块卡）', () => {
  const sectionCard = {
    materialId: 'mat1',
    materialTitle: '七下英语',
    sectionId: '01JXREALSECTION00000000000000',
    sectionLabel: 'Unit 4 At the weekend',
    kind: 'MIXED' as const,
    words: [
      { entryId: 'e1', word: 'apple', meaning: '苹果', kind: 'WORD' as const },
      { entryId: 'e2', word: 'go to school', meaning: '去上学', kind: 'PHRASE' as const },
    ],
  }

  it('幂等键换成词条级的 words:，不沿用真实板块 id；词条与口径照搬', () => {
    expect(wordCardFromSectionCard(sectionCard)).toEqual({
      source: 'MATERIAL',
      sectionId: 'words:',
      sourceLabel: '《七下英语》的 Unit 4 At the weekend',
      kind: 'MIXED',
      words: sectionCard.words,
    })
  })

  it('拿折算出的卡「再听一遍」：工具原样带回 words: 键与全量词条', async () => {
    const lastCard = wordCardFromSectionCard(sectionCard)
    const result = await toolWith({}).lookup({ ...baseLookup, text: '再听一遍刚才那些词', lastCard })
    expect(result.status).toBe('WORDS')
    if (result.status !== 'WORDS') return
    expect(result.sectionId).toBe('words:')
    expect(result.words).toEqual(lastCard.words)
  })
})

describe('S26 听写工具 · 只发照片的探词', () => {
  it('图上是词表才返回带 askFirst 的确认卡', async () => {
    const tool = toolWith({
      photo: photoReturning({ looksLikeWordList: true, confidence: 0.9, words: [{ word: 'apple', meaning: '苹果' }] }),
    })
    const card = await tool.probeImage(WORDLIST_IMAGE, 'msg_probe')
    expect(card?.words).toHaveLength(1)
    expect(card?.askFirst).toBe(true)
    expect(card?.sectionId).toBe('photo:msg_probe')
  })

  it('判不准/不是词表：不问', async () => {
    const tool = toolWith({
      photo: photoReturning({ looksLikeWordList: true, confidence: 0.2, words: [{ word: 'apple', meaning: '' }] }),
    })
    expect(await tool.probeImage(IMAGE, 'msg_probe')).toBeNull()
  })
})
