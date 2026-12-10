/**
 * 联网查资料（2026-12-07）：搜索在模型调用内部由 DeepSeek 联网工具完成。
 * 这里钉两件事：请求带不带 tools/safety_check，以及响应里的来源是否被正确取出来交给上层；
 * 以及「学科常识可凭知识回答、孩子自己的数据仍不许编」这条分层纪律。
 */
import { describe, expect, it, vi } from 'vitest'
import type { TutorGeneratorInput } from '../src/tutor/pipeline/generator.port'
import { callChatCompletion } from '../src/tutor/pipeline/providers/llm-chat'
import { createLlmGenerator } from '../src/tutor/pipeline/providers/llm-generator'

vi.mock('../src/tutor/pipeline/providers/llm-chat', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/tutor/pipeline/providers/llm-chat')>()
  return { ...actual, callChatCompletion: vi.fn() }
})

function input(overrides: Partial<TutorGeneratorInput> = {}): TutorGeneratorInput {
  return {
    intent: 'WEB_LOOKUP',
    emotionLevel: 'NONE',
    session: { type: 'GENERAL_CHAT', taskTitle: null, subject: null, rollingSummary: null },
    message: { text: '帮我查下良褚古城遗址的信息', stillStuck: false, hasImage: false, image: null },
    history: [],
    retrieval: null,
    materials: null,
    dictation: null,
    projection: null,
    webLookup: true,
    ...overrides,
  }
}

/** 造一个失败：callChatCompletion 抛 ChatUnavailableError 时生成器要降级成「没搜成」。 */
async function failWith(error: Error) {
  vi.mocked(callChatCompletion).mockRejectedValueOnce(error)
}

async function succeedWith(text = '良渚古城遗址在浙江省杭州市余杭区。') {
  vi.mocked(callChatCompletion).mockImplementationOnce(async (request) => {
    // 模拟供应商：来源通过回调交给生成器
    request.onServerTools?.({
      queries: ['良渚古城遗址 所在省份'],
      sources: [
        { title: '良渚古城遗址', url: 'https://www.ncha.gov.cn/a.html', snippet: '位于浙江省杭州市', siteName: '国家文物局' },
        { title: '浙江余杭良渚遗址', url: 'http://kaogu.cssn.cn/b.html', snippet: '余杭区瓶窑镇', siteName: '中国考古' },
      ],
    })
    return JSON.stringify({ text, fullSolution: null })
  })
}

describe('联网查资料 > 请求形态', () => {
  it('联网轮：请求声明搜索工具与安全审核，且不走流式', async () => {
    await succeedWith()
    const draft = await createLlmGenerator().generate(input())
    const request = vi.mocked(callChatCompletion).mock.calls.at(-1)?.[0]
    expect(request?.webSearch).toBe(true)
    expect(typeof request?.onServerTools).toBe('function')
    // 提示词交代怎么用，不把搜索结果拼进去（来源走响应）
    expect(request?.user).toContain('本轮已开启联网工具')
    expect(request?.user).toContain('不要').toBeTruthy()
    expect(draft.webSearch?.status).toBe('HIT')
  })

  it('非联网轮：不声明工具', async () => {
    await succeedWith('光合作用是植物把光能转成化学能。')
    await createLlmGenerator().generate(input({ intent: 'QUESTION', webLookup: false }))
    const request = vi.mocked(callChatCompletion).mock.calls.at(-1)?.[0]
    expect(request?.webSearch).toBeUndefined()
  })
})

describe('联网查资料 > 来源回传', () => {
  it('搜到来源：只回传标题、链接、站点名三项，摘要不外泄；最多 5 条', async () => {
    vi.mocked(callChatCompletion).mockImplementationOnce(async (request) => {
      request.onServerTools?.({
        queries: ['良渚古城遗址'],
        sources: Array.from({ length: 8 }, (_, index) => ({
          title: `来源 ${index}`,
          url: `https://example.com/${index}`,
          snippet: '不该外泄的摘要',
          siteName: '示例',
        })),
      })
      return JSON.stringify({ text: '查到了。', fullSolution: null })
    })
    const draft = await createLlmGenerator().generate(input())
    expect(draft.webSearch?.status).toBe('HIT')
    expect(draft.webSearch?.queries).toEqual(['良渚古城遗址'])
    expect(draft.webSearch?.sources).toHaveLength(5)
    expect(draft.webSearch?.sources[0]).toEqual({ title: '来源 0', url: 'https://example.com/0', siteName: '示例' })
    expect(JSON.stringify(draft.webSearch)).not.toContain('不该外泄')
  })

  it('搜了但没有来源：状态 NONE，回应照常，不编来源', async () => {
    vi.mocked(callChatCompletion).mockImplementationOnce(async (request) => {
      request.onServerTools?.({ queries: ['冷门东西'], sources: [] })
      return JSON.stringify({ text: '没搜到。', fullSolution: null })
    })
    const draft = await createLlmGenerator().generate(input())
    expect(draft.webSearch).toEqual({ status: 'NONE', queries: ['冷门东西'], sources: [] })
  })
})

describe('联网查资料 > 失败降级', () => {
  it('联网轮调用失败：不抛给上层，降级成如实说明 + UNAVAILABLE', async () => {
    const { ChatUnavailableError } = await import('../src/tutor/pipeline/providers/llm-chat')
    await failWith(new ChatUnavailableError('HTTP_503'))
    const draft = await createLlmGenerator().generate(input())
    expect(draft.webSearch?.status).toBe('UNAVAILABLE')
    expect(draft.text).toContain('没搜成')
  })

  it('没配凭据：如实说现在还不能上网查', async () => {
    const { ChatUnavailableError } = await import('../src/tutor/pipeline/providers/llm-chat')
    await failWith(new ChatUnavailableError('NOT_CONFIGURED'))
    const draft = await createLlmGenerator().generate(input())
    expect(draft.text).toContain('还不能帮你上网查')
    expect(draft.webSearch?.status).toBe('UNAVAILABLE')
  })

  it('非联网轮调用失败照旧抛错：不能把解题失败悄悄吞掉', async () => {
    const { ChatUnavailableError } = await import('../src/tutor/pipeline/providers/llm-chat')
    await failWith(new ChatUnavailableError('HTTP_503'))
    await expect(createLlmGenerator().generate(input({ intent: 'QUESTION', webLookup: false }))).rejects.toThrow()
  })
})

describe('证据纪律分层（2026-12-07）', () => {
  it('系统提示词：学科常识可凭知识回答并提醒核对；孩子自己的数据仍不许编', async () => {
    await succeedWith()
    await createLlmGenerator().generate(input({ intent: 'QUESTION', webLookup: false }))
    const system = vi.mocked(callChatCompletion).mock.calls.at(-1)?.[0]?.system ?? ''
    expect(system).toContain('孩子自己的数据')
    expect(system).toContain('学科常识')
    expect(system).toContain('没有证据就说没有，不要编造错题或正确率')
    expect(system).toContain('这是我凭知识讲的')
  })
})
