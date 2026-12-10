/** 供应商调用观测：不存图片原文，流式结束记录合并正文和用量。 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { runWithObservation, type LlmCallRecord } from '@server/llm'
import { callChatCompletion, streamChatCompletion } from '../src/tutor/pipeline/providers/llm-chat'

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })

describe('模型调用记录', () => {
  it('普通调用保存原文和媒体摘要，不保存图片内容', async () => {
    vi.stubEnv('VISION_API_KEY', 'test')
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: '答案' } }], usage: { prompt_tokens: 4, completion_tokens: 2 } }), { status: 200 })))
    const records: LlmCallRecord[] = []
    const result = await runWithObservation({ sink: { save: async record => { records.push(record) } }, messageId: 'm1' }, () =>
      callChatCompletion({ purpose: 'generate', model: 'test', user: '题目', images: [{ mimeType: 'image/png', base64: 'c2VjcmV0' }] }))
    expect(result).toBe('答案')
    expect(records[0]).toMatchObject({ messageId: 'm1', status: 'OK', promptTokens: 4, completionTokens: 2, imageRefs: [{ mimeType: 'image/png', bytes: 6 }] })
    expect(JSON.stringify(records)).not.toContain('c2VjcmV0')
  })
  it('流式保留输出和供应商返回的用量', async () => {
    vi.stubEnv('VISION_API_KEY', 'test')
    const events = ['data: {"choices":[{"delta":{"content":"你好"}}]}', 'data: {"choices":[],"usage":{"prompt_tokens":3,"completion_tokens":1}}', 'data: [DONE]'].join('\n\n') + '\n\n'
    vi.stubGlobal('fetch', vi.fn(async () => new Response(events, { status: 200 })))
    const records: LlmCallRecord[] = []
    await runWithObservation({ sink: { save: async record => { records.push(record) } } }, async () => {
      for await (const _chunk of streamChatCompletion({ purpose: 'generate', model: 'test', user: '问题' })) { /* 消费流 */ }
    })
    expect(records[0]).toMatchObject({ status: 'OK', responsePayload: { content: '你好' }, promptTokens: 3, completionTokens: 1 })
  })
  it('业务识别出无效模型输出将回退规则时记录 FALLBACK', async () => {
    vi.stubEnv('VISION_API_KEY', 'test')
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: '不是 JSON' } }] }), { status: 200 })))
    const records: LlmCallRecord[] = []
    await runWithObservation({ sink: { save: async record => { records.push(record) } } }, () =>
      callChatCompletion({ model: 'test', user: '题目', fallsBack: () => true }))
    expect(records[0]).toMatchObject({ status: 'FALLBACK', responsePayload: { content: '不是 JSON' } })
  })
  it('供应商超时记为 TIMEOUT，原错误仍向上抛出', async () => {
    vi.stubEnv('VISION_API_KEY', 'test')
    vi.stubGlobal('fetch', vi.fn(async () => { throw new DOMException('timeout', 'TimeoutError') }))
    const records: LlmCallRecord[] = []
    await expect(runWithObservation({ sink: { save: async record => { records.push(record) } } }, () =>
      callChatCompletion({ model: 'test', user: '题目' }))).rejects.toThrow('TIMEOUT')
    expect(records[0]).toMatchObject({ status: 'TIMEOUT', errorSummary: 'TIMEOUT' })
  })
  it('供应商 HTTP 错误不泄漏请求正文', async () => {
    vi.stubEnv('VISION_API_KEY', 'test')
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { message: '凭据 test，图片 c2VjcmV0', token: 'private', access_token: 'private-access', client_secret: 'private-secret', code: 'bad_key' } }), { status: 401 })))
    const records: LlmCallRecord[] = []
    await expect(runWithObservation({ sink: { save: async record => { records.push(record) } } }, () =>
      callChatCompletion({ model: 'test', user: '题目', images: [{ mimeType: 'image/png', base64: 'c2VjcmV0' }] }))).rejects.toThrow('HTTP_401')
    expect(records[0]).toMatchObject({ status: 'ERROR', httpStatus: 401, errorSummary: 'HTTP_401', responsePayload: { providerError: { error: { code: 'bad_key' } } } })
    expect(JSON.stringify(records)).not.toContain('c2VjcmV0')
    expect(JSON.stringify(records)).not.toContain('private')
    expect(JSON.stringify(records[0].responsePayload)).not.toContain('test')
  })
})
