/**
 * S19 P0（批改服务迁移）：供应商调用统一走 fetchProviderJson，
 * 每次请求落一条 LlmCall——模型、文本与图片摘要可查，密钥与 base64 不入库；
 * 非 2xx 记 ERROR、超时记 TIMEOUT，业务错误语义不变。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { runWithObservation, type LlmCallRecord, type LlmCallSink } from '@server/llm'
import { fetchProviderJson } from '../src/pipeline/providers/provider-http'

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

/** 一张 3 字节的假图片：足够验证摘要口径，不涉及真实像素。 */
const IMAGE_BASE64 = Buffer.from('abc').toString('base64')

function visionRequest(): RequestInit {
  return {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer grading-secret-key' },
    body: JSON.stringify({
      model: 'vision-test-model',
      temperature: 0,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: '你是批改助手' },
        {
          role: 'user',
          content: [
            { type: 'text', text: '这一页的题目是什么？' },
            { type: 'image_url', image_url: { url: `data:image/png;base64,${IMAGE_BASE64}` } },
          ],
        },
      ],
    }),
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('S19 批改供应商调用观测', () => {
  it('成功调用落一条记录：模型、图片摘要、用量都在，密钥与 base64 不在', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ choices: [{ message: { content: '{}' } }], usage: { prompt_tokens: 11, completion_tokens: 22 } }), {
          status: 200,
        }),
      ),
    )
    const { sink, records } = captureSink()

    const response = await runWithObservation({ sink }, () =>
      fetchProviderJson('https://provider.example/chat/completions', visionRequest(), 5_000, 'vision'),
    )

    expect(response.ok).toBe(true)
    expect(records).toHaveLength(1)
    const record = records[0]!
    expect(record).toMatchObject({
      purpose: 'grading-vision',
      provider: 'vision',
      model: 'vision-test-model',
      status: 'OK',
      httpStatus: 200,
      promptTokens: 11,
      completionTokens: 22,
    })
    expect(record.imageRefs).toEqual([{ mimeType: 'image/png', bytes: 3 }])
    const serialized = JSON.stringify(record)
    expect(serialized).not.toContain(IMAGE_BASE64)
    expect(serialized).not.toContain('grading-secret-key')
    expect(serialized).toContain('这一页的题目是什么？')
  })

  it('非 2xx 记 ERROR 并带状态码，调用结果仍是 ok=false（错误语义由调用方处理）', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('boom', { status: 502 })))
    const { sink, records } = captureSink()

    const response = await runWithObservation({ sink }, () =>
      fetchProviderJson('https://provider.example/chat/completions', visionRequest(), 5_000, 'vision'),
    )
    expect(response).toMatchObject({ ok: false, status: 502 })

    expect(records).toHaveLength(1)
    expect(records[0]).toMatchObject({ status: 'ERROR', httpStatus: 502, errorSummary: 'HTTP_502' })
  })

  it('观测写入失败不影响供应商调用结果', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 })),
    )
    const failingSink: LlmCallSink = {
      save: async () => {
        throw new Error('DB_DOWN')
      },
    }

    const response = await runWithObservation({ sink: failingSink }, () =>
      fetchProviderJson('https://provider.example/chat/completions', visionRequest(), 5_000, 'vision'),
    )

    expect(response.ok).toBe(true)
  })
})
