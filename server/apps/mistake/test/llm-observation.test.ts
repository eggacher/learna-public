/**
 * S19 P0（错题服务迁移）：分类调用必须落一条 LlmCall——
 * 只记 prompt 文本与状态，不记密钥；观测失败不能影响分类结果。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { runWithObservation, type LlmCallRecord, type LlmCallSink } from '@server/llm'
import { createLlmClassifier } from '../src/mistakes/providers/llm-classifier'
import { recognizeQuestion } from '../src/mistakes/providers/vision-recognizer'
import { KNOWLEDGE_POINT_SKELETON, knowledgePointPath } from '../src/mistakes/knowledge-point-skeleton'

const existingPath = knowledgePointPath(KNOWLEDGE_POINT_SKELETON[0])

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

afterEach(() => {
  vi.unstubAllGlobals()
  delete process.env.VISION_API_KEY
})

describe('S19 分类调用观测', () => {
  it('成功调用落一条 classify 记录，payload 有题目、没有密钥', async () => {
    process.env.VISION_API_KEY = 'secret-key-should-not-leak'
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ path: existingPath, confidence: 0.9 }) } }] }), {
          status: 200,
        }),
      ),
    )
    const { sink, records } = captureSink()

    const diagnosis = await runWithObservation({ sink }, () =>
      createLlmClassifier().classifyDetailed!({ question: '12 × 8 等于多少' }),
    )

    // 命中的 path 不产生诊断原因（reason 只在认不出时给）
    expect(diagnosis.reason).toBeNull()
    expect(diagnosis.classification).not.toBeNull()
    expect(records).toHaveLength(1)
    const record = records[0]!
    expect(record).toMatchObject({ purpose: 'classify', provider: 'deepseek', status: 'OK', httpStatus: 200 })
    expect(record.latencyMs).toBeGreaterThanOrEqual(0)
    expect(JSON.stringify(record.requestPayload)).toContain('12 × 8')
    expect(JSON.stringify(record.requestPayload)).not.toContain('secret-key-should-not-leak')
    expect(JSON.stringify(record.requestPayload)).not.toContain('Bearer')
  })

  it('请求失败落 ERROR 记录，并把 MISTAKE_CLASSIFIER_UNAVAILABLE 照旧抛给业务', async () => {
    process.env.VISION_API_KEY = 'test-key'
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('ECONNRESET')))
    const { sink, records } = captureSink()

    await expect(
      runWithObservation({ sink }, () => createLlmClassifier().classifyDetailed!({ question: '12 × 8' })),
    ).rejects.toThrow('MISTAKE_CLASSIFIER_UNAVAILABLE')

    expect(records).toHaveLength(1)
    expect(records[0]).toMatchObject({ purpose: 'classify', status: 'ERROR' })
  })

  it('观测写入失败不影响分类结果', async () => {
    process.env.VISION_API_KEY = 'test-key'
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ path: existingPath, confidence: 0.9 }) } }] }), {
          status: 200,
        }),
      ),
    )
    const failingSink: LlmCallSink = {
      save: async () => {
        throw new Error('DB_DOWN')
      },
    }

    const diagnosis = await runWithObservation({ sink: failingSink }, () =>
      createLlmClassifier().classifyDetailed!({ question: '12 × 8' }),
    )

    expect(diagnosis.classification).not.toBeNull()
  })
})

describe('S19 识别调用观测', () => {
  it('识别请求只记图片摘要，不记 base64', async () => {
    process.env.VISION_API_KEY = 'test-key'
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({ question: '半径 4cm 的圆面积？', studentAnswer: null, subject: 'MATH', hasDiagram: false, confidence: 0.9 }),
                },
              },
            ],
          }),
          { status: 200 },
        ),
      ),
    )
    const { sink, records } = captureSink()

    const recognized = await runWithObservation({ sink }, () =>
      recognizeQuestion({ image: Buffer.from('fake-image-bytes'), contentType: 'image/jpeg' }),
    )

    expect(recognized.question).toContain('半径 4cm')
    expect(records).toHaveLength(1)
    const record = records[0]!
    expect(record).toMatchObject({ purpose: 'recognize', status: 'OK', httpStatus: 200 })
    expect(record.imageRefs).toEqual([{ mimeType: 'image/jpeg', bytes: Buffer.from('fake-image-bytes').length }])
    expect(JSON.stringify(record)).not.toContain('fake-image-bytes')
    expect(JSON.stringify(record)).not.toContain('base64')
  })
})
