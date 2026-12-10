/**
 * 转写服务的失败映射单测：三类失败要说成三句不同的话。
 *
 * 集成测试用的是缺省替身（永远成功），供应商挂掉/拒绝/听不清这几种前提造不出来，
 * 因此在这里用端口替身把错误码钉住。
 */
import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import { AsrProviderError, type AsrProvider } from '../src/tutor/transcription/asr.port'
import { createAsrFromEnv } from '../src/tutor/transcription/create-asr'
import { TranscriptionService } from '../src/tutor/transcription/transcription.service'
import type { MediaService } from '../src/tutor/media.service'
import type { PrismaService } from '../src/prisma/prisma.module'
import type { LlmObservationService } from '../src/tutor/llm-observation.service'

interface Recording {
  mediaId: string
  contentType: string
  transcript: string | null
}

/** 只实现转写用到的那几个方法：假仓库比 mock 框架更容易读懂。 */
function makeService(asr: AsrProvider, audio: Recording = { mediaId: 'aud_1', contentType: 'audio/mp4', transcript: null }) {
  const updates: { transcript?: string; transcriptProvider?: string }[] = []
  const prisma = {
    tutorMedia: {
      update: async ({ data }: { data: { transcript?: string; transcriptProvider?: string } }) => {
        updates.push(data)
        return data
      },
    },
  } as unknown as PrismaService
  const media = {
    getAudio: async () => audio,
    readAudio: async () => ({ content: Buffer.from('audio'), contentType: audio.contentType }),
  } as unknown as MediaService
  const observation = { save: async () => undefined } as unknown as LlmObservationService
  return { service: new TranscriptionService(prisma, media, observation, asr), updates }
}

describe('转写失败的三类说法', () => {
  it('供应商不可用 → 503，提示先打字', async () => {
    const asr: AsrProvider = {
      name: 'stub',
      transcribe: async () => {
        throw new AsrProviderError('UNAVAILABLE', 'stub', 'connect timeout')
      },
    }
    const { service } = makeService(asr)

    await expect(service.transcribe('child_1', 'aud_1')).rejects.toMatchObject({
      status: 503,
      type: 'TUTOR_TRANSCRIPTION_UNAVAILABLE',
    })
  })

  it('供应商拒绝 → 502，提示可重试或打字', async () => {
    const asr: AsrProvider = {
      name: 'stub',
      transcribe: async () => {
        // 3300（参数错误）归 REJECTED；3301（听不清）已在百度适配器内转为空串「没听清」，不会到这里
        throw new AsrProviderError('REJECTED', 'stub', 'err_no=3300')
      },
    }
    const { service } = makeService(asr)

    await expect(service.transcribe('child_1', 'aud_1')).rejects.toMatchObject({
      status: 502,
      type: 'TUTOR_TRANSCRIPTION_FAILED',
    })
  })

  it('识别出空文本 → 422「没听清」，不落库', async () => {
    const asr: AsrProvider = { name: 'stub', transcribe: async () => '   ' }
    const { service, updates } = makeService(asr)

    await expect(service.transcribe('child_1', 'aud_1')).rejects.toMatchObject({
      status: 422,
      type: 'TUTOR_TRANSCRIPTION_EMPTY',
    })
    expect(updates).toHaveLength(0)
  })

  it('意外异常也归到可重试的 502，不冒成 500', async () => {
    const asr: AsrProvider = {
      name: 'stub',
      transcribe: async () => {
        throw new Error('boom')
      },
    }
    const { service } = makeService(asr)

    await expect(service.transcribe('child_1', 'aud_1')).rejects.toMatchObject({
      status: 502,
      type: 'TUTOR_TRANSCRIPTION_FAILED',
    })
  })
})

describe('转写结果落库', () => {
  it('成功时写入文本与供应商名', async () => {
    const asr: AsrProvider = { name: 'stub', transcribe: async () => '  第二步怎么写  ' }
    const { service, updates } = makeService(asr)

    const result = await service.transcribe('child_1', 'aud_1')
    expect(result.text).toBe('第二步怎么写')
    expect(updates[0]).toMatchObject({ transcript: '第二步怎么写', transcriptProvider: 'stub' })
  })

  it('已有转写直接返回，不再调供应商（重试不计费）', async () => {
    let called = 0
    const asr: AsrProvider = {
      name: 'stub',
      transcribe: async () => {
        called += 1
        return '新的识别结果'
      },
    }
    const { service } = makeService(asr, { mediaId: 'aud_1', contentType: 'audio/mp4', transcript: '上次的识别结果' })

    const result = await service.transcribe('child_1', 'aud_1')
    expect(result.text).toBe('上次的识别结果')
    expect(called).toBe(0)
  })
})

describe('createAsrFromEnv 环境变量装配', () => {
  const originalEnv = { ...process.env }

  afterEach(() => {
    process.env = { ...originalEnv }
  })

  it('缺省返回 fake 替身', () => {
    delete process.env.ASR_PROVIDER
    const asr = createAsrFromEnv()
    expect(asr.name).toBe('fake-asr')
  })

  it('使用通用 ASR_API_KEY / ASR_SECRET_KEY 成功装配 baidu 适配器', () => {
    process.env.ASR_PROVIDER = 'baidu'
    process.env.ASR_API_KEY = 'test_key'
    process.env.ASR_SECRET_KEY = 'test_secret'
    delete process.env.BAIDU_ASR_API_KEY
    delete process.env.BAIDU_ASR_SECRET_KEY

    const asr = createAsrFromEnv()
    expect(asr.name).toBe('baidu-asr')
  })

  it('向下兼容旧变量 BAIDU_ASR_API_KEY / BAIDU_ASR_SECRET_KEY', () => {
    process.env.ASR_PROVIDER = 'baidu'
    delete process.env.ASR_API_KEY
    delete process.env.ASR_SECRET_KEY
    process.env.BAIDU_ASR_API_KEY = 'legacy_key'
    process.env.BAIDU_ASR_SECRET_KEY = 'legacy_secret'

    const asr = createAsrFromEnv()
    expect(asr.name).toBe('baidu-asr')
  })

  it('ASR_PROVIDER=baidu 缺少密钥时抛出明确异常', () => {
    process.env.ASR_PROVIDER = 'baidu'
    delete process.env.ASR_API_KEY
    delete process.env.ASR_SECRET_KEY
    delete process.env.BAIDU_ASR_API_KEY
    delete process.env.BAIDU_ASR_SECRET_KEY
    delete process.env.BAIDU_OCR_API_KEY
    delete process.env.BAIDU_OCR_SECRET_KEY

    expect(() => createAsrFromEnv()).toThrow('缺少 ASR_API_KEY / ASR_SECRET_KEY')
  })
})
