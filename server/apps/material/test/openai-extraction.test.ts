/**
 * 两段式抽取的 fetch 桩单测：侦察 → 定位 → 逐单元 → 合并的编排行为验证。
 * 不调真网络：fetch 按调用序返回预制 SSE 响应，桩协议忠实于方舟流式格式
 * （data: 帧夹 delta.content，[DONE] 结尾）。质量评测不在此（纪律：LLM 质量不进门禁）。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { logger } from '@server/log'
import { createOpenAiExtraction } from '../src/extract/providers/openai-extraction'

/** 把一段 JSON 文本包成方舟风格的 SSE 流响应（content 拆两片 delta 模拟真实分块）。 */
function sseResponse(jsonText: string): Response {
  const frames = [
    `data: ${JSON.stringify({ choices: [{ delta: { content: jsonText.slice(0, 8) } }] })}`,
    `data: ${JSON.stringify({ choices: [{ delta: { content: jsonText.slice(8) } }] })}`,
    'data: [DONE]',
    '',
  ]
  return new Response(frames.join('\n'))
}

function jsonFrame(value: unknown): string {
  return JSON.stringify(value)
}

/** 从 fetch 桩的调用参数里取出 system 提示词（区分侦察/单元/全文三种调用）。 */
function systemOf(init: RequestInit | undefined): string {
  const body = JSON.parse((init?.body ?? '') as string) as { messages: { role: string; content: string }[] }
  return body.messages.find((message) => message.role === 'system')?.content ?? ''
}

function userOf(init: RequestInit | undefined): string {
  const body = JSON.parse((init?.body ?? '') as string) as { messages: { role: string; content: string }[] }
  return body.messages.find((message) => message.role === 'user')?.content ?? ''
}

const OUTLINE_SIGNATURE = '结构侦察员'
const SECTION_SIGNATURE = '条目列表'
const WHOLE_SIGNATURE = '结构化助手'

const SAMPLE_TEXT = [
  '目录：第一单元 …… 1 / 第二单元 …… 5',
  '第一单元·推荐一个好地方',
  '把一个地方介绍清楚。深圳湾公园让人流连忘返。',
  '第二单元·我的家人',
  '家人的特点是写作的起点。爷爷五点起床侍弄兰花。',
].join('\n')

const OUTLINE_JSON = jsonFrame({
  title: '四上习作指导',
  subject: 'CHINESE',
  structured: true,
  sections: [
    { label: '第一单元·推荐一个好地方', firstLine: '把一个地方介绍清楚' },
    { label: '第二单元·我的家人', firstLine: '家人的特点是写作的起点' },
  ],
})

const SECTION_ONE_JSON = jsonFrame({
  entries: [{ kind: 'POINT', payload: { heading: '写作目标', points: ['把一个地方介绍清楚'] } }],
})
const SECTION_TWO_JSON = jsonFrame({
  entries: [{ kind: 'WORD', payload: { word: '家人', meaning: 'family members' } }],
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('资料抽取 > 两段式编排', () => {
  it('有结构资料：侦察 + 每单元一次调用，段序与锚点顺序一致，单元调用只见自己的文本段', async () => {
    const fetchMock = vi.fn(async (_url: string | URL, init?: RequestInit) => {
      const system = systemOf(init)
      if (system.includes(OUTLINE_SIGNATURE)) return sseResponse(OUTLINE_JSON)
      if (system.includes(SECTION_SIGNATURE)) {
        // 两个单元各自的文本段：按 user 内容分发对应条目响应
        if (userOf(init).includes('深圳湾公园')) return sseResponse(SECTION_ONE_JSON)
        if (userOf(init).includes('爷爷五点起床')) return sseResponse(SECTION_TWO_JSON)
        throw new Error('单元调用带入了意外文本段')
      }
      throw new Error('意外走进了全文抽取路径')
    })
    vi.stubGlobal('fetch', fetchMock)

    const port = createOpenAiExtraction({ apiKey: 'test-key', baseUrl: 'https://llm.test/api/v3', model: 'test-model' })
    const draft = await port.extract({ text: SAMPLE_TEXT })

    expect(draft.title).toBe('四上习作指导')
    expect(draft.subject).toBe('CHINESE')
    expect(draft.sections).toHaveLength(2)
    expect(draft.sections[0]?.label).toBe('第一单元·推荐一个好地方')
    expect(draft.sections[0]?.entries[0]?.kind).toBe('POINT')
    expect(draft.sections[1]?.entries[0]?.kind).toBe('WORD')
    // 侦察 1 次 + 单元 2 次，绝没有全文调用
    expect(fetchMock).toHaveBeenCalledTimes(3)
    const calls = fetchMock.mock.calls
    expect(systemOf(calls[1]?.[1] as RequestInit).includes(SECTION_SIGNATURE)).toBe(true)
  })

  it('structured=false：只调侦察 + 全文两次，草稿来自全文抽取路径', async () => {
    const WHOLE_JSON = jsonFrame({
      title: '单词清单',
      subject: 'ENGLISH',
      sections: [{ label: '全部单词', entries: [{ kind: 'WORD', payload: { word: 'city', meaning: '城市' } }] }],
    })
    const fetchMock = vi.fn(async (_url: string | URL, init?: RequestInit) => {
      const system = systemOf(init)
      if (system.includes(OUTLINE_SIGNATURE)) {
        return sseResponse(jsonFrame({ title: '单词清单', subject: 'ENGLISH', structured: false, sections: [] }))
      }
      if (system.includes(WHOLE_SIGNATURE)) return sseResponse(WHOLE_JSON)
      throw new Error('无结构资料不应走进单元抽取')
    })
    vi.stubGlobal('fetch', fetchMock)

    const port = createOpenAiExtraction({ apiKey: 'test-key', baseUrl: 'https://llm.test/api/v3', model: 'test-model' })
    const draft = await port.extract({ text: 'city: 城市\ncountry: 国家' })

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(draft.sections).toHaveLength(1)
    expect(draft.sections[0]?.label).toBe('全部单词')
    expect(draft.sections[0]?.entries[0]?.payload).toEqual({ word: 'city', meaning: '城市' })
  })

  it('单元调用失败：整体抛 MATERIAL_EXTRACTION_UNAVAILABLE，不产出半份草稿', async () => {
    const fetchMock = vi.fn(async (_url: string | URL, init?: RequestInit) => {
      if (systemOf(init).includes(OUTLINE_SIGNATURE)) return sseResponse(OUTLINE_JSON)
      // 第二个单元的调用失败
      if (userOf(init).includes('爷爷五点起床')) {
        return new Response('upstream exploded', { status: 500 })
      }
      return sseResponse(SECTION_ONE_JSON)
    })
    vi.stubGlobal('fetch', fetchMock)

    const port = createOpenAiExtraction({ apiKey: 'test-key', baseUrl: 'https://llm.test/api/v3', model: 'test-model' })
    await expect(port.extract({ text: SAMPLE_TEXT })).rejects.toThrow('MATERIAL_EXTRACTION_UNAVAILABLE (HTTP 500')
  })

  it('锚点失败并入前段：第二个 label 定位失败时只产一段，条目覆盖全文前段内容', async () => {
    const fetchMock = vi.fn(async (_url: string | URL, init?: RequestInit) => {
      const system = systemOf(init)
      if (system.includes(OUTLINE_SIGNATURE)) {
        return sseResponse(jsonFrame({
          title: '四上习作指导',
          subject: 'CHINESE',
          structured: true,
          // 第二个 label 在样例文本中不存在（LLM 抄错了标题）
          sections: [
            { label: '第一单元·推荐一个好地方', firstLine: '' },
            { label: '第二单元·我的家人（抄错版）', firstLine: '' },
          ],
        }))
      }
      if (system.includes(SECTION_SIGNATURE)) {
        // 并段后唯一一次单元调用必须覆盖到第二单元的内容（前段延伸到文末）
        expect(userOf(init)).toContain('爷爷五点起床')
        return sseResponse(SECTION_ONE_JSON)
      }
      throw new Error('锚点部分失败不应退化全文抽取')
    })
    vi.stubGlobal('fetch', fetchMock)

    const port = createOpenAiExtraction({ apiKey: 'test-key', baseUrl: 'https://llm.test/api/v3', model: 'test-model' })
    const draft = await port.extract({ text: SAMPLE_TEXT })

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(draft.sections).toHaveLength(1)
    expect(draft.sections[0]?.label).toBe('第一单元·推荐一个好地方')
  })
})

describe('资料抽取 > 预算观测', () => {
  /** 侦察响应 + 单单元文本；usage 帧带 completion_tokens 验证 SSE 用量提取链路。 */
  async function extractWithUsage(completionTokens: number): Promise<{ info: unknown[]; warn: unknown[] }> {
    const outlineFrames = [
      `data: ${JSON.stringify({ choices: [{ delta: { content: OUTLINE_JSON.slice(0, 6) } }] })}`,
      `data: ${JSON.stringify({ choices: [{ delta: { content: OUTLINE_JSON.slice(6) } }] })}`,
      'data: [DONE]',
      '',
    ]
    const usageFrame = `data: ${JSON.stringify({ choices: [], usage: { completion_tokens: completionTokens, total_tokens: completionTokens + 100 } })}`
    const sectionFrames = [
      `data: ${JSON.stringify({ choices: [{ delta: { content: SECTION_ONE_JSON.slice(0, 6) } }] })}`,
      `data: ${JSON.stringify({ choices: [{ delta: { content: SECTION_ONE_JSON.slice(6) } }] })}`,
      usageFrame,
      'data: [DONE]',
      '',
    ]
    vi.stubGlobal('fetch', vi.fn(async (_url: string | URL, init?: RequestInit) => {
      if (systemOf(init).includes(OUTLINE_SIGNATURE)) return new Response(outlineFrames.join('\n'))
      if (systemOf(init).includes(SECTION_SIGNATURE)) return new Response(sectionFrames.join('\n'))
      throw new Error('意外调用')
    }))
    const info: unknown[] = []
    const warn: unknown[] = []
    vi.spyOn(logger, 'info').mockImplementation((...args: unknown[]) => info.push(args))
    vi.spyOn(logger, 'warn').mockImplementation((...args: unknown[]) => warn.push(args))
    const port = createOpenAiExtraction({ apiKey: 'test-key', baseUrl: 'https://llm.test/api/v3', model: 'test-model' })
    await port.extract({ text: SAMPLE_TEXT })
    return { info, warn }
  }

  it('单元完成打 info 日志：label/输入字符数/completion/max 齐备', async () => {
    const { info } = await extractWithUsage(300)
    const unitLogs = info.flat().join('\n').split('\n').filter((line: unknown) => String(line).includes('unit done'))
    expect(unitLogs.length).toBeGreaterThanOrEqual(1)
    expect(unitLogs.join('')).toContain('第一单元·推荐一个好地方'.slice(0, 20))
    expect(unitLogs.join('')).toContain('completion=300/8192')
  })

  it('completion 达预算 95% 升级为 warn（疑似截断告警）', async () => {
    const { warn } = await extractWithUsage(8000)
    expect(warn.flat().join('')).toContain('疑似被截断')
  })

  it('completion 远低于预算时不告警', async () => {
    const { warn } = await extractWithUsage(300)
    expect(warn.flat().join('')).not.toContain('疑似被截断')
  })

  it('全文退化路径输入超长截断时打 warn（不再静默）', async () => {
    const longText = `${'词'.repeat(60_001)}`
    const fetchMock = vi.fn(async (_url: string | URL, init?: RequestInit) => {
      if (systemOf(init).includes(OUTLINE_SIGNATURE)) {
        return sseResponse(jsonFrame({ title: '清单', subject: 'UNKNOWN', structured: false, sections: [] }))
      }
      return sseResponse(jsonFrame({
        title: '清单',
        subject: 'UNKNOWN',
        sections: [{ label: '内容', entries: [{ kind: 'POINT', payload: { heading: '词', points: ['词'] } }] }],
      }))
    })
    vi.stubGlobal('fetch', fetchMock)
    const warn: unknown[] = []
    vi.spyOn(logger, 'warn').mockImplementation((...args: unknown[]) => warn.push(args))
    const port = createOpenAiExtraction({ apiKey: 'test-key', baseUrl: 'https://llm.test/api/v3', model: 'test-model' })
    await port.extract({ text: longText })
    expect(warn.flat().join('')).toContain('超长截断')
    // 截断确实生效：全文调用只收到 60k + 截断标记
    const wholeCall = fetchMock.mock.calls.find((call) => systemOf(call[1] as RequestInit).includes(WHOLE_SIGNATURE))
    expect((userOf(wholeCall?.[1] as RequestInit) ?? '').length).toBeLessThan(60_100)
  })
})

describe('资料抽取 > 条目级容错', () => {
  it('单元响应混入无效条目：跳过并 warn，有效条目照常合并，不失败整份', async () => {
    const sectionJson = jsonFrame({
      entries: [
        { kind: 'POINT', payload: { heading: '写作目标', points: ['把一个地方介绍清楚'] } },
        { kind: 'POINT', payload: { heading: '空知识点', points: ['', '   '] } },
        { kind: 'WORD', payload: { word: '深圳' } },
        'not-an-object',
        { kind: 'WORD', payload: { word: '公园', meaning: 'park' } },
      ],
    })
    const frames = [
      `data: ${JSON.stringify({ choices: [{ delta: { content: OUTLINE_JSON.slice(0, 6) } }] })}`,
      `data: ${JSON.stringify({ choices: [{ delta: { content: OUTLINE_JSON.slice(6) } }] })}`,
      'data: [DONE]',
      '',
    ]
    const sectionFrames = [
      `data: ${JSON.stringify({ choices: [{ delta: { content: sectionJson.slice(0, 6) } }] })}`,
      `data: ${JSON.stringify({ choices: [{ delta: { content: sectionJson.slice(6) } }] })}`,
      'data: [DONE]',
      '',
    ]
    vi.stubGlobal('fetch', vi.fn(async (_url: string | URL, init?: RequestInit) => {
      if (systemOf(init).includes(OUTLINE_SIGNATURE)) return new Response(frames.join('\n'))
      if (systemOf(init).includes(SECTION_SIGNATURE)) return new Response(sectionFrames.join('\n'))
      throw new Error('意外调用')
    }))
    const warn: unknown[] = []
    vi.spyOn(logger, 'warn').mockImplementation((...args: unknown[]) => warn.push(args))
    const port = createOpenAiExtraction({ apiKey: 'test-key', baseUrl: 'https://llm.test/api/v3', model: 'test-model' })
    const draft = await port.extract({ text: SAMPLE_TEXT })

    // 桩对两个单元返回同一响应：每单元 5 条进（2 好 3 坏）→ 2 条出，共 4 条
    const entries = draft.sections.flatMap((section) => section.entries)
    expect(entries).toHaveLength(4)
    // 坏条目（空 points / 缺 meaning / 非对象）全部没进草稿
    expect(JSON.stringify(entries)).not.toContain('空知识点')
    expect(JSON.stringify(entries)).not.toContain('深圳')
    expect(entries.every((entry) => entry.kind === 'POINT' || entry.kind === 'WORD')).toBe(true)
    expect(warn.flat().join('')).toContain('跳过无效条目')
  })

  it('points 混入空白项被过滤，非空白项保留（trim 后）', async () => {
    const { requireDraft } = await import('../src/extract/extraction.port')
    const draft = requireDraft({
      title: '测试',
      subject: 'CHINESE',
      sections: [{
        label: '单元',
        entries: [{ kind: 'POINT', payload: { heading: '技巧', points: ['好的第一条', '  ', '', '好的第二条'] } }],
      }],
    })
    expect(draft.sections[0]?.entries[0]?.payload).toEqual({
      heading: '技巧',
      points: ['好的第一条', '好的第二条'],
    })
  })
})
