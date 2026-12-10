/** 真适配器解析视觉输出时，必须经过程序核对才能返回 A 档。 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createLlmGenerator } from '../src/reviews/providers/question-generator'
import type { GenerationInput } from '../src/reviews/generation.port'

const input: GenerationInput = {
  sourceQuestion: '如图所示', sourceStudentAnswer: null, sourceExplanation: null,
  subject: 'MATH', knowledgePointPath: null, gradeLevel: 'GRADE_7',
  sourceImage: { content: Buffer.from('image'), contentType: 'image/jpeg' },
}

function mockModelResponse(value: unknown) {
  vi.stubEnv('VISION_API_KEY', 'test-key')
  vi.stubEnv('VISION_BASE_URL', 'https://vision.example')
  vi.stubEnv('VISION_MODEL', 'vision-model')
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
    choices: [{ message: { content: JSON.stringify(value) } }],
  }), { status: 200, headers: { 'content-type': 'application/json' } })))
}

const candidate = {
  tier: 'A',
  diagram: {
    type: 'TABLE', title: '统计表', unit: '个',
    entries: [{ label: '甲', value: 6 }, { label: '乙', value: 4 }], operation: 'SUM', selected: [0, 1],
  },
  standardAnswer: '10', hint: '把两组数据相加。', explanation: '6加4等于10。',
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('带图模型出题核对', () => {
  it('程序生成题干并核对通过后返回模板图', async () => {
    mockModelResponse(candidate)
    const question = await createLlmGenerator().generate(input)
    expect(question.question).toBe('根据统计表，甲和乙一共是多少个？')
    expect(question.standardAnswer).toBe('10')
    expect(question.diagram?.type).toBe('TABLE')
    expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe('https://vision.example/chat/completions')
  })

  it('答案不一致或模型选择 B/C 时不提供新题', async () => {
    mockModelResponse({ ...candidate, standardAnswer: '11' })
    await expect(createLlmGenerator().generate(input)).rejects.toThrow('REVIEW_DIAGRAM_UNSUPPORTED')
    mockModelResponse({ tier: 'B' })
    await expect(createLlmGenerator().generate(input)).rejects.toThrow('REVIEW_DIAGRAM_UNSUPPORTED')
    mockModelResponse({ tier: 'C' })
    await expect(createLlmGenerator().generate(input)).rejects.toThrow('REVIEW_DIAGRAM_UNSUPPORTED')
  })

  it('缺失字段算结构错误，英语带图题直接不提供', async () => {
    mockModelResponse({ tier: 'A' })
    await expect(createLlmGenerator().generate(input)).rejects.toThrow('REVIEW_QUESTION_GENERATION_FAILED')
    mockModelResponse({ ...candidate, diagram: null })
    await expect(createLlmGenerator().generate(input)).rejects.toThrow('REVIEW_QUESTION_GENERATION_FAILED')
    mockModelResponse({ ...candidate, hint: ' ' })
    await expect(createLlmGenerator().generate(input)).rejects.toThrow('REVIEW_QUESTION_GENERATION_FAILED')
    await expect(createLlmGenerator().generate({ ...input, subject: 'ENGLISH' })).rejects.toThrow('REVIEW_DIAGRAM_UNSUPPORTED')
  })
})
