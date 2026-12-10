/**
 * 真实拍照听写提取适配器的单测（S26 小步 3）：解析必须「严格」——
 * 只抄模型给出的词，不补词、不改拼写；整条不合法就判失败，让工具如实说读不了，而不是编一张空词表。
 * 模型本身不可复现，所以把 callChatCompletion 换成替身，只钉适配器自己的行为。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PhotoDictationExtraction } from '../src/tutor/pipeline/photo-dictation.port'
import { callChatCompletion } from '../src/tutor/pipeline/providers/llm-chat'
import { createLlmPhotoDictation, parseExtraction } from '../src/tutor/pipeline/providers/llm-photo-dictation'

vi.mock('../src/tutor/pipeline/providers/llm-chat', () => ({
  callChatCompletion: vi.fn(),
}))

const IMAGE = { mimeType: 'image/jpeg', base64: 'aGVsbG8=' }

function wordlistJson(): string {
  return JSON.stringify({
    looksLikeWordList: true,
    confidence: 0.9,
    words: [{ word: 'apple', meaning: '苹果' }, { word: 'banana', meaning: '香蕉' }],
  })
}

afterEach(() => {
  vi.mocked(callChatCompletion).mockReset()
  delete process.env.VISION_MODEL
  delete process.env.EXTRACTION_MODEL
})

describe('解析模型输出：只抄不补', () => {
  it('标准 JSON：词条照抄（拼错的也原样保留），没有释义就留空，空白说明不带 reason', () => {
    const parsed = parseExtraction(JSON.stringify({
      looksLikeWordList: true,
      confidence: 0.9,
      words: [{ word: ' apple ', meaning: ' 苹果 ' }, { word: 'appel', meaning: '' }],
      reason: '  ',
    }))
    expect(parsed).toEqual({
      looksLikeWordList: true,
      confidence: 0.9,
      words: [{ word: 'apple', meaning: '苹果' }, { word: 'appel', meaning: '' }],
    })
  })

  it('带 ```json 围栏、围栏后面还跟着换行：照样解析', () => {
    const parsed = parseExtraction(`\`\`\`json\n${wordlistJson()}\n\`\`\`\n`)
    expect(parsed?.words.map((word) => word.word)).toEqual(['apple', 'banana'])
  })

  it('不是词表：looksLikeWordList=false、词条为空，原样带回，不替模型补词', () => {
    const parsed = parseExtraction(JSON.stringify({ looksLikeWordList: false, confidence: 0.2, words: [], reason: '是一道数学题' }))
    expect(parsed).toEqual({ looksLikeWordList: false, confidence: 0.2, words: [], reason: '是一道数学题' })
  })

  it('整条不合法就判失败（返回 null），不编空词表', () => {
    for (const raw of ['不是 JSON', '', '[]', 'null', '{"words":[]}', '{"looksLikeWordList":"yes"}']) {
      expect(parseExtraction(raw), JSON.stringify(raw)).toBeNull()
    }
  })

  it('confidence 越界或不是数字：夹到 0..1 或按 0，不让非法置信度把非词表照片抬过阈值', () => {
    const withConfidence = (confidence: unknown) => parseExtraction(JSON.stringify({ looksLikeWordList: true, confidence, words: [] }))
    expect(withConfidence(1.7)?.confidence).toBe(1)
    expect(withConfidence(-0.5)?.confidence).toBe(0)
    expect(withConfidence('很高')?.confidence).toBe(0)
  })

  it('词条里缺 word 的条目丢弃，其余保留顺序', () => {
    const parsed = parseExtraction(JSON.stringify({
      looksLikeWordList: true,
      confidence: 0.9,
      words: [{ word: '' }, { meaning: '只有释义' }, null, '不是对象', { word: 'ok', meaning: '好' }],
    }))
    expect(parsed?.words).toEqual([{ word: 'ok', meaning: '好' }])
  })
})

describe('选哪个模型', () => {
  it('模型名跟视觉链路走（VISION_MODEL），不借教辅抽取的 EXTRACTION_MODEL——那条链有自己的端点，名字对不上会被供应商拒', async () => {
    process.env.VISION_MODEL = 'vision-model'
    process.env.EXTRACTION_MODEL = 'extraction-model'
    vi.mocked(callChatCompletion).mockResolvedValue(wordlistJson())

    const extraction: PhotoDictationExtraction = await createLlmPhotoDictation().extract(IMAGE)

    expect(extraction.words).toHaveLength(2)
    expect(vi.mocked(callChatCompletion).mock.calls.at(-1)?.[0].model).toBe('vision-model')
  })

  it('没配 VISION_MODEL 时用缺省；请求带图、temperature 0、purpose 可观测', async () => {
    vi.mocked(callChatCompletion).mockResolvedValue(wordlistJson())

    await createLlmPhotoDictation().extract(IMAGE)

    const request = vi.mocked(callChatCompletion).mock.calls.at(-1)?.[0]
    expect(request?.model).toBe('deepseek-flash')
    expect(request?.images).toEqual([IMAGE])
    expect(request?.temperature).toBe(0)
    expect(request?.purpose).toBe('dictation-extract')
  })

  it('模型输出不合法：适配器抛错，由工具翻译成 UNAVAILABLE', async () => {
    vi.mocked(callChatCompletion).mockResolvedValue('这不是 JSON')

    await expect(createLlmPhotoDictation().extract(IMAGE)).rejects.toThrow('PHOTO_DICTATION_BAD_OUTPUT')
  })
})
