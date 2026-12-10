/**
 * 纸笔听写批改（S14 P 步）：判分规则 + VLM 转写严格校验。
 * 纪律：VLM 只认字、规则判对（ADR-0002）；测试不访问外部模型。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DictationGradingService,
  isDictationCorrect,
  nextPageStartIndex,
  normalizeDictationAnswer,
  resolveGradingWordList,
} from '../src/tasks/dictation-grading'

const image = { buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9]), mimetype: 'image/jpeg' }
const service = new DictationGradingService()
const words = [
  { entryId: 'e1', word: 'city', meaning: '城市' },
  { entryId: 'e2', word: 'supermarket', meaning: '超市' },
  { entryId: 'e3', word: 'I live near the supermarket.', meaning: '我住在超市附近。' },
]

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('听写判分规则（与服务端归一化同源）', () => {
  it('大小写与多种连字符/空格书写变体判对', () => {
    expect(isDictationCorrect('City', 'city')).toBe(true)
    expect(isDictationCorrect('super-market', 'supermarket')).toBe(false) // 连字符归一成空格后与无空格不等——拼写变了就是错了
    expect(normalizeDictationAnswer('Super Market')).toBe('super market')
    expect(isDictationCorrect('Super Market', 'super market')).toBe(true)
  })

  it('句尾标点容错、拼写错判错', () => {
    expect(isDictationCorrect('I live near the supermarket.', 'I live near the supermarket')).toBe(true)
    expect(isDictationCorrect('I live near the supermaket.', 'I live near the supermarket.')).toBe(false)
  })
})

describe('拍照转写 > 前置校验', () => {
  it('缺少图片或密钥时不发请求', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    vi.stubEnv('VISION_API_KEY', '')
    await expect(service.transcribePaper(undefined, words)).rejects.toMatchObject({ status: 400, type: 'TASK_DICTATION_PHOTO_INVALID' })
    await expect(service.transcribePaper(image, words)).rejects.toMatchObject({ status: 503, type: 'TASK_DICTATION_PHOTO_NOT_CONFIGURED' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('拒绝签名与声明类型不一致的内容', async () => {
    vi.stubGlobal('fetch', vi.fn())
    vi.stubEnv('VISION_API_KEY', 'test-key')
    await expect(
      service.transcribePaper({ buffer: Buffer.from('not an image'), mimetype: 'image/jpeg' }, words),
    ).rejects.toMatchObject({ status: 400, type: 'TASK_DICTATION_PHOTO_INVALID' })
  })
})

describe('多页续接起点（纯规则）', () => {
  it('末尾空白格不算已用完：漏写一格不会让下一页整体前移', () => {
    expect(nextPageStartIndex(0, [
      { index: 20, written: '柱子' },
      { index: 21, written: '' },
      { index: 22, written: '' },
    ])).toBe(20)
  })

  it('整页没写出内容时起点不动，避免跳过整页', () => {
    expect(nextPageStartIndex(20, [{ index: 21, written: '' }, { index: 22, written: '?' }])).toBe(22)
    expect(nextPageStartIndex(20, [{ index: 21, written: '' }])).toBe(20)
  })
})

describe('拍照转写 > VLM 输出严格校验', () => {
  function mockVlm(content: unknown) {
    vi.stubEnv('VISION_API_KEY', 'test-key')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      choices: [{ finish_reason: 'stop', message: { content: typeof content === 'string' ? content : JSON.stringify(content) } }],
    }), { status: 200 })))
  }

  it('合法转写原样保留拼写错误，图片以 base64 进入请求', async () => {
    mockVlm({ items: [
      { index: 1, written: 'City' },
      { index: 2, written: 'supermaket' },
      { index: 3, written: 'I live near the supermaket.' },
    ] })
    await expect(service.transcribePaper(image, words)).resolves.toEqual([
      { index: 1, written: 'City' },
      { index: 2, written: 'supermaket' },
      { index: 3, written: 'I live near the supermaket.' },
    ])
    const fetchMock = vi.mocked(fetch)
    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string)
    expect(body.messages[0].content[1].image_url.url).toMatch(/^data:image\/jpeg;base64,/)
    expect(body.messages[0].content[0].text).toContain('1. city')
    expect(body.messages[0].content[0].text).toContain('3. I live near the supermarket.')
  })

  it('中文听写拍照转写沿用乱序后的词表位置并判分', async () => {
    const chineseWords = [
      { entryId: 'c2', word: '蝴蝶', meaning: '' },
      { entryId: 'c1', word: '蜻蜓', meaning: '' },
    ]
    mockVlm({ items: [{ index: 1, written: '蝴蝶' }, { index: 2, written: '晴蜓' }] })
    const transcribed = await service.transcribePaper(image, chineseWords)
    const fetchMock = vi.mocked(fetch)
    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string)
    expect(body.messages[0].content[0].text).toContain('中文纸面照片')
    expect(body.messages[0].content[0].text).toContain('1. 蝴蝶')
    expect(body.messages[0].content[0].text).toContain('2. 蜻蜓')
    expect(service.gradeWords(transcribed, chineseWords)).toEqual([
      { entryId: 'c2', word: '蝴蝶', meaning: '', written: '蝴蝶', correct: true },
      { entryId: 'c1', word: '蜻蜓', meaning: '', written: '晴蜓', correct: false },
    ])
  })

  it('词表只用来定位：提示词禁止按词表或拼音补字（S28 误勾复盘）', async () => {
    mockVlm({ items: [{ index: 1, written: 'City' }, { index: 2, written: '' }, { index: 3, written: '' }] })
    await service.transcribePaper(image, words)
    const prompt = JSON.parse(vi.mocked(fetch).mock.calls[0][1].body as string).messages[0].content[0].text as string
    expect(prompt).toContain('绝不能当成核对或补全的依据')
    expect(prompt).toContain('不许补成正确单词')
    expect(prompt).toContain('written 用空字符串')
  })

  it('中文提示词同样禁止补字，并区分「看不清」', async () => {
    const chineseWords = [{ entryId: 'c1', word: '平整', meaning: '' }]
    mockVlm({ items: [{ index: 1, written: '平' }] })
    await service.transcribePaper(image, chineseWords)
    const prompt = JSON.parse(vi.mocked(fetch).mock.calls[0][1].body as string).messages[0].content[0].text as string
    expect(prompt).toContain('只写了一个「平」就返回「平」')
    expect(prompt).toContain('不得用它推断或补全汉字')
    expect(prompt).toContain('written 用 "?"')
  })

  it('只写了半个词、或标了看不清，都不算对', () => {
    const chineseWords = [
      { entryId: 'c1', word: '平整', meaning: '' },
      { entryId: 'c2', word: '耸立', meaning: '' },
      { entryId: 'c3', word: '盘旋', meaning: '' },
    ]
    const graded = service.gradeWords(
      [{ index: 1, written: '平' }, { index: 2, written: '立' }, { index: 3, written: '?' }],
      chineseWords,
    )
    expect(graded.map((item) => item.correct)).toEqual([false, false, false])
  })

  it('第二页接着上一页最后一个写了内容的位置编号（S28 多页）', async () => {
    const chineseWords = [
      { entryId: 'c1', word: '平整', meaning: '' },
      { entryId: 'c2', word: '耸立', meaning: '' },
      { entryId: 'c3', word: '盘旋', meaning: '' },
    ]
    mockVlm({ items: [
      { index: 2, written: '立' },
      { index: 3, written: '转' },
    ] })
    await expect(service.transcribePaper(image, chineseWords, { pageNumber: 2, totalPages: 2, startIndex: 1 })).resolves.toEqual([
      { index: 2, written: '立' },
      { index: 3, written: '转' },
    ])
    const prompt = JSON.parse(vi.mocked(fetch).mock.calls[0][1].body as string).messages[0].content[0].text as string
    expect(prompt).toContain('这是第 2 页（共 2 页）')
    expect(prompt).toContain('从第 2 格开始编号')
    expect(prompt).toContain('2. 耸立')
    expect(prompt).not.toContain('1. 平整')
  })

  it('本页越界的 index 仍按格式错误拒绝', async () => {
    mockVlm({ items: [{ index: 1, written: '箭头' }] })
    await expect(service.transcribePaper(image, words, { pageNumber: 2, totalPages: 2, startIndex: 1 }))
      .rejects.toMatchObject({ status: 502, type: 'TASK_DICTATION_GRADE_RESULT_INVALID' })
  })

  it('坏 JSON / 空数组 / 非字符串 written 一律 502', async () => {
    mockVlm('{不是 JSON')
    await expect(service.transcribePaper(image, words)).rejects.toMatchObject({ status: 502, type: 'TASK_DICTATION_GRADE_RESULT_INVALID' })
    mockVlm({ items: [] })
    await expect(service.transcribePaper(image, words)).rejects.toMatchObject({ status: 502, type: 'TASK_DICTATION_GRADE_RESULT_INVALID' })
    mockVlm({ items: [{ index: 1, written: 42 }] })
    await expect(service.transcribePaper(image, words)).rejects.toMatchObject({ status: 502, type: 'TASK_DICTATION_GRADE_RESULT_INVALID' })
  })
})

describe('转写结果 → 逐词成绩', () => {
  it('漏位按没写判错、越位忽略、书写变体判对', () => {
    const graded = service.gradeWords(
      [
        { index: 1, written: 'City' },
        { index: 3, written: 'I live near the supermarket' },
        { index: 4, written: '越界的幽灵内容' },
      ],
      words,
    )
    expect(graded).toEqual([
      { entryId: 'e1', word: 'city', meaning: '城市', written: 'City', correct: true },
      { entryId: 'e2', word: 'supermarket', meaning: '超市', written: '', correct: false },
      { entryId: 'e3', word: 'I live near the supermarket.', meaning: '我住在超市附近。', written: 'I live near the supermarket', correct: true },
    ])
  })
})

describe('批改词表解析（有序子集）', () => {
  const payload = {
    materialId: 'm1',
    materialTitle: 'T',
    sectionId: 's1',
    sectionLabel: 'L',
    kind: 'WORD' as const,
    words,
  }

  it('缺省=快照全量；JSON 字符串按给定顺序取子集', () => {
    expect(resolveGradingWordList(payload, undefined).map((item) => item.entryId)).toEqual(['e1', 'e2', 'e3'])
    expect(
      resolveGradingWordList(payload, JSON.stringify(['e3', 'e1'])).map((item) => item.entryId),
    ).toEqual(['e3', 'e1'])
  })

  it('空列表 / 未知词条 / 重复 / 坏 JSON 一律 400', () => {
    expect(() => resolveGradingWordList(payload, '[]')).toThrowError(/不能为空/)
    expect(() => resolveGradingWordList(payload, JSON.stringify(['e9']))).toThrowError(/不在词表/)
    expect(() => resolveGradingWordList(payload, JSON.stringify(['e1', 'e1']))).toThrowError(/重复/)
    expect(() => resolveGradingWordList(payload, '{bad')).toThrowError(/格式错误/)
  })
})
