/**
 * S19 P0（资料服务迁移）：抽取的三类调用（侦察/单元/全文）都要落 LlmCall，
 * 记录里能查到 prompt 与用量，但没有密钥；观测失败不影响抽取结果。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { runWithObservation, type LlmCallRecord, type LlmCallSink } from '@server/llm'
import { chatJson } from '../src/extract/providers/extraction-calls'

function sseResponse(jsonText: string): Response {
  const frames = [
    `data: ${JSON.stringify({ choices: [{ delta: { content: jsonText.slice(0, 6) } }] })}`,
    `data: ${JSON.stringify({ choices: [{ delta: { content: jsonText.slice(6) } }] })}`,
    `data: ${JSON.stringify({ choices: [], usage: { completion_tokens: 128 } })}`,
    'data: [DONE]',
    '',
  ]
  return new Response(frames.join('\n'))
}

function captureSink(): { sink: LlmCallSink; records: LlmCallRecord[] } {
  const records: LlmCallRecord[] = []
  return {
    records,
    sink: {
      save: async (record) => {
        records.push(record)
      },
    },
  }
}

const OPTIONS = {
  apiKey: 'test-secret-key',
  baseUrl: 'https://api.deepseek.com',
  model: 'deepseek-flash',
  system: '你是抽取助手',
  user: 'Unit 1 My friends\n\nfriend 朋友',
  purpose: 'extract-section',
} as const

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('S19 资料抽取观测', () => {
  it('一次抽取落一条记录：purpose/model/用量/内容预览齐全，密钥不入库', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sseResponse('{"entries":[]}')))
    const { sink, records } = captureSink()

    const result = await runWithObservation({ sink }, () => chatJson({ ...OPTIONS }))

    expect(result.content).toContain('entries')
    expect(result.completionTokens).toBe(128)
    expect(records).toHaveLength(1)
    const record = records[0]!
    expect(record).toMatchObject({
      purpose: 'extract-section',
      provider: 'deepseek',
      model: 'deepseek-flash',
      status: 'OK',
      httpStatus: 200,
      completionTokens: 128,
    })
    expect(JSON.stringify(record.requestPayload)).toContain('Unit 1 My friends')
    expect(JSON.stringify(record)).not.toContain('test-secret-key')
  })

  it('HTTP 非 2xx 记 ERROR 且带状态码，业务仍抛 MATERIAL_EXTRACTION_UNAVAILABLE', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('rate limited', { status: 429 })))
    const { sink, records } = captureSink()

    await expect(
      runWithObservation({ sink }, () => chatJson({ ...OPTIONS })),
    ).rejects.toThrow('MATERIAL_EXTRACTION_UNAVAILABLE')

    expect(records).toHaveLength(1)
    // 非 2xx 必须记成 ERROR 并带真实状态码，不能伪装成成功调用
    expect(records[0]).toMatchObject({ status: 'ERROR', httpStatus: 429, errorSummary: 'HTTP_429' })
  })

  it('观测写入失败不改变抽取结果', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sseResponse('{"entries":[]}')))
    const failingSink: LlmCallSink = {
      save: async () => {
        throw new Error('DB_DOWN')
      },
    }

    const result = await runWithObservation({ sink: failingSink }, () => chatJson({ ...OPTIONS }))

    expect(result.content).toContain('entries')
  })
})
