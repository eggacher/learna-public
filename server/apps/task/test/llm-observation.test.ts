/**
 * S19 P0（任务服务迁移）：拍照识别与听写转写都要落 LlmCall——
 * 图片只留 MIME 与字节数，密钥与 base64 不入库；非 2xx 记 ERROR 带状态码。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { runWithObservation, type LlmCallRecord, type LlmCallSink } from '@server/llm'
import { PhotoRecognitionService } from '../src/tasks/photo-recognition.service'
import { DictationGradingService } from '../src/tasks/dictation-grading'

const PNG = Buffer.from('89504e470d0a1a0a0000', 'hex')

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

function photoResponse(items: unknown): Response {
  return new Response(
    JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(items) } }] }),
    { status: 200 },
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
  delete process.env.VISION_API_KEY
})

describe('S19 任务服务模型调用观测', () => {
  it('拍照识别落一条记录，图片只留摘要', async () => {
    process.env.VISION_API_KEY = 'task-secret-key'
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(photoResponse({ items: [{ title: '口算 P21', subject: 'MATH' }] })))
    const { sink, records } = captureSink()

    const result = await runWithObservation({ sink }, () =>
      new PhotoRecognitionService().recognize({ buffer: PNG, mimetype: 'image/png' }),
    )

    expect(result.items).toHaveLength(1)
    expect(records).toHaveLength(1)
    const record = records[0]!
    expect(record).toMatchObject({ purpose: 'task-photo-recognize', status: 'OK', httpStatus: 200 })
    expect(record.imageRefs).toEqual([{ mimeType: 'image/png', bytes: PNG.length }])
    const serialized = JSON.stringify(record)
    expect(serialized).not.toContain('task-secret-key')
    expect(serialized).not.toContain(PNG.toString('base64'))
  })

  it('听写转写落一条记录，非 2xx 记 ERROR 且带状态码', async () => {
    process.env.VISION_API_KEY = 'task-secret-key'
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('overloaded', { status: 503 })))
    const { sink, records } = captureSink()

    await expect(
      runWithObservation({ sink }, () =>
        new DictationGradingService().transcribePaper({ buffer: PNG, mimetype: 'image/png' }, [
          { word: 'friend' },
          { word: 'quiet' },
        ]),
      ),
    ).rejects.toThrow('TASK_DICTATION_GRADE_PROVIDER_ERROR')

    expect(records).toHaveLength(1)
    expect(records[0]).toMatchObject({
      purpose: 'task-dictation-transcribe',
      status: 'ERROR',
      httpStatus: 503,
      errorSummary: 'HTTP_503',
    })
  })
})
