/** 验证模型返回不能绕过草稿校验；测试不访问外部模型。 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PhotoRecognitionService } from '../src/tasks/photo-recognition.service'

const image = { buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9]), mimetype: 'image/jpeg' }
const service = new PhotoRecognitionService()

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('拍照任务草稿校验', () => {
  it('缺少图片或模型密钥时不发送请求', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    vi.stubEnv('VISION_API_KEY', '')
    await expect(service.recognize(undefined)).rejects.toMatchObject({ status: 400, type: 'TASK_PHOTO_INVALID' })
    await expect(service.recognize(image)).rejects.toMatchObject({ status: 503, type: 'TASK_PHOTO_NOT_CONFIGURED' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('拒绝文件签名和声明类型不一致的内容', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    vi.stubEnv('VISION_API_KEY', 'test-key')
    await expect(service.recognize({ buffer: Buffer.from('not an image'), mimetype: 'image/jpeg' })).rejects.toMatchObject({ status: 400, type: 'TASK_PHOTO_INVALID' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('合法结果保留未知学科并使用图片消息', async () => {
    vi.stubEnv('VISION_API_KEY', 'test-key')
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ items: [{ title: '练习册 P12', subject: null }] }) } }],
    }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(service.recognize(image)).resolves.toEqual({ items: [{ title: '练习册 P12', subject: null }] })
    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.model).toBe('deepseek-flash')
    expect(body.messages[0].content[1].image_url.url).toMatch(/^data:image\/jpeg;base64,/)
  })

  it('供应商额外参数会合并进请求体，坏 JSON 不影响识别', async () => {
    vi.stubEnv('VISION_API_KEY', 'test-key')
    // 每次调用返回新 Response：响应体只能读一次，复用同一实例会让第二次报格式错。
    const fetchMock = vi.fn().mockImplementation(async () => new Response(JSON.stringify({
      choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ items: [] }) } }],
    }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    vi.stubEnv('VISION_EXTRA_PARAMS', JSON.stringify({ thinking: { type: 'disabled' } }))
    await service.recognize(image)
    const withParams = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(withParams.thinking).toEqual({ type: 'disabled' })
    // 原有字段不能被额外参数挤掉。
    expect(withParams.model).toBe('deepseek-flash')
    expect(withParams.response_format).toEqual({ type: 'json_object' })

    vi.stubEnv('VISION_EXTRA_PARAMS', '{不是 JSON')
    await expect(service.recognize(image)).resolves.toEqual({ items: [] })
    const withoutParams = JSON.parse(fetchMock.mock.calls[1][1].body)
    expect(withoutParams.thinking).toBeUndefined()
  })

  it('分组清单支持语文，并向模型明确组内继承和跨科目切换', async () => {
    vi.stubEnv('VISION_API_KEY', 'test-key')
    const items = [
      { title: '知能 P21–P22', subject: 'MATH' },
      { title: '口算练习', subject: 'MATH' },
      { title: '作文《我的爸爸》', subject: 'CHINESE' },
      { title: '写字 P21', subject: 'CHINESE' },
      { title: '听写 apples', subject: 'ENGLISH' },
    ]
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ items }) } }],
    }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(service.recognize(image)).resolves.toEqual({ items })
    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.messages[0].content[0].text).toContain('继承')
    expect(body.messages[0].content[0].text).toContain('下一个科目标题')
  })

  it('非法 JSON、不明学科和截断输出拒绝返回成功', async () => {
    vi.stubEnv('VISION_API_KEY', 'test-key')
    for (const choice of [
      { finish_reason: 'stop', message: { content: '{' } },
      { finish_reason: 'stop', message: { content: JSON.stringify({ items: [{ title: '题目', subject: '语文' }] }) } },
      { finish_reason: 'length', message: { content: '{"items":[]}' } },
    ]) {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ choices: [choice] }), { status: 200 })))
      await expect(service.recognize(image)).rejects.toMatchObject({ status: 502, type: 'TASK_PHOTO_RESULT_INVALID' })
    }
  })
})
