/**
 * S19 P0（复习服务迁移）：出题与判定调用必须各落一条 LlmCall——
 * 文本全量、图片只留 MIME 与字节数，密钥与 base64 都不入库；观测失败不影响业务。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { runWithObservation, type LlmCallRecord, type LlmCallSink } from '@server/llm'
import { createLlmGenerator } from '../src/reviews/providers/question-generator'
import { createLlmJudge } from '../src/reviews/providers/answer-judge'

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

function chatResponse(content: string): Response {
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 })
}

afterEach(() => {
  vi.unstubAllGlobals()
  delete process.env.REVIEW_API_KEY
  delete process.env.VISION_API_KEY
})

describe('S19 复习出题与判定观测', () => {
  it('出题落一条 generate 记录，prompt 可读且不含密钥', async () => {
    process.env.REVIEW_API_KEY = 'review-secret-key'
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        chatResponse(
          JSON.stringify({
            question: '一个半圆半径 3cm，求周长。',
            standardAnswer: '15.42cm',
            judgeable: true,
            hint: '先算整圆周长再取一半加直径。',
            explanation: '半圆周长 = πr + 2r。',
          }),
        ),
      ),
    )
    const { sink, records } = captureSink()

    const generated = await runWithObservation({ sink }, () =>
      createLlmGenerator().generate({
        subject: 'MATH',
        sourceQuestion: '半径 3cm 的圆，周长是多少？',
      } as never),
    )

    expect(generated.question).toContain('半圆')
    expect(records).toHaveLength(1)
    const record = records[0]!
    expect(record).toMatchObject({ purpose: 'generate', status: 'OK', httpStatus: 200 })
    expect(JSON.stringify(record.requestPayload)).toContain('半径 3cm 的圆')
    expect(JSON.stringify(record.requestPayload)).not.toContain('review-secret-key')
  })

  it('判定图片只看摘要：记录里没有 base64，imageRefs 有 MIME 与字节数', async () => {
    process.env.REVIEW_API_KEY = 'test-key'
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(chatResponse(JSON.stringify({ result: 'CORRECT', reason: null }))),
    )
    const { sink, records } = captureSink()
    const content = Buffer.from('fake-image-bytes')

    const verdict = await runWithObservation({ sink }, () =>
      createLlmJudge().judgeImage({
        question: '1/2 + 1/4 = ?',
        standardAnswer: '3/4',
        answerImage: { content, contentType: 'image/png' },
      } as never),
    )

    expect(verdict.result).toBe('CORRECT')
    expect(records).toHaveLength(1)
    const record = records[0]!
    expect(record).toMatchObject({ purpose: 'judge', status: 'OK' })
    expect(record.imageRefs).toEqual([{ mimeType: 'image/png', bytes: content.length }])
    expect(JSON.stringify(record)).not.toContain('fake-image-bytes')
  })

  it('模型不可用时落 ERROR 记录，业务照旧报 REVIEW_MODEL_UNAVAILABLE', async () => {
    process.env.REVIEW_API_KEY = 'test-key'
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('ECONNRESET')))
    const { sink, records } = captureSink()

    await expect(
      runWithObservation({ sink }, () =>
        createLlmJudge().judgeText({ question: '2+2', standardAnswer: '4', answerText: '四' } as never),
      ),
    ).rejects.toThrow('REVIEW_MODEL_UNAVAILABLE')

    expect(records).toHaveLength(1)
    expect(records[0]).toMatchObject({ purpose: 'judge', status: 'ERROR' })
  })
})
