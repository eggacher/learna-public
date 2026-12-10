/**
 * 真实分类适配器的「守门」部分单测（不调网络）：
 * 模型输出只要不是清单内的 path，就必须当作分类失败，不能落成新节点。
 */
import { describe, expect, it, vi } from 'vitest'
import { toClassification } from '../src/mistakes/providers/llm-classifier'
import { createLlmClassifier } from '../src/mistakes/providers/llm-classifier'
import { KNOWLEDGE_POINT_SKELETON, knowledgePointPath } from '../src/mistakes/knowledge-point-skeleton'

const existing = knowledgePointPath(KNOWLEDGE_POINT_SKELETON[0])

describe('模型输出校验', () => {
  it('清单内的 path 被接受，并补全学科与层级', () => {
    const result = toClassification(JSON.stringify({ path: existing, confidence: 0.8 }))
    expect(result).toMatchObject({
      subject: KNOWLEDGE_POINT_SKELETON[0].subject,
      category: KNOWLEDGE_POINT_SKELETON[0].category,
      topic: KNOWLEDGE_POINT_SKELETON[0].topic,
      label: KNOWLEDGE_POINT_SKELETON[0].label,
    })
    expect(result?.classifierVersion).toMatch(/-v1$/)
  })

  it('清单外的 path 被拒绝，模型不能造节点', () => {
    expect(toClassification(JSON.stringify({ path: 'MATH/数与代数/分数/超纲知识点' }))).toBeNull()
    // 层级不完整也不行
    expect(toClassification(JSON.stringify({ path: 'MATH/数与代数' }))).toBeNull()
  })

  it('path 为 null 视为认不出', () => {
    expect(toClassification(JSON.stringify({ path: null }))).toBeNull()
  })

  it('非 JSON 与非字符串内容被拒绝', () => {
    expect(toClassification('我觉得是分数')).toBeNull()
    expect(toClassification(undefined)).toBeNull()
    expect(toClassification({ path: existing })).toBeNull()
  })

  it('允许被 ```json 代码块包裹', () => {
    const wrapped = '```json\n' + JSON.stringify({ path: existing }) + '\n```'
    expect(toClassification(wrapped)).not.toBeNull()
  })
})

describe('未配置模型时', () => {
  it('报错而不是静默返回认不出', async () => {
    const saved = process.env.VISION_API_KEY
    delete process.env.VISION_API_KEY
    try {
      await expect(createLlmClassifier().classify({ question: '12 × 8 = ▢' })).rejects.toThrow(
        'MISTAKE_CLASSIFIER_NOT_CONFIGURED',
      )
    } finally {
      if (saved === undefined) delete process.env.VISION_API_KEY
      else process.env.VISION_API_KEY = saved
    }
  })
})

describe('供应商限额', () => {
  it('额度耗尽与临时限流分别返回可诊断原因，不保存供应商正文', async () => {
    const saved = process.env.VISION_API_KEY
    process.env.VISION_API_KEY = 'test-key'
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { code: 'AccountQuotaExceeded' } }), { status: 429 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { code: 'RateLimitExceeded' } }), { status: 429 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { code: 'invalid_api_key' } }), { status: 401 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { code: 'access_denied' } }), { status: 403 }))
    vi.stubGlobal('fetch', fetchMock)
    try {
      const classifier = createLlmClassifier()
      expect(await classifier.classifyDetailed!({ question: '12 × 8' })).toMatchObject({ reason: 'CLASSIFIER_QUOTA_EXHAUSTED', response: null })
      expect(await classifier.classifyDetailed!({ question: '12 × 8' })).toMatchObject({ reason: 'CLASSIFIER_RATE_LIMITED', response: null })
      expect(await classifier.classifyDetailed!({ question: '12 × 8' })).toMatchObject({ reason: 'CLASSIFIER_AUTH_FAILED', response: null })
      expect(await classifier.classifyDetailed!({ question: '12 × 8' })).toMatchObject({ reason: 'CLASSIFIER_AUTH_FAILED', response: null })
    } finally {
      vi.unstubAllGlobals()
      if (saved === undefined) delete process.env.VISION_API_KEY
      else process.env.VISION_API_KEY = saved
    }
  })
})
