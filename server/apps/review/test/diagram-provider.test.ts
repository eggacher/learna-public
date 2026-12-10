/** 带图请求不能误用单独配置的纯文本出题端点。 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { modelConfig } from '../src/reviews/providers/chat'

afterEach(() => vi.unstubAllEnvs())

describe('带图出题模型配置', () => {
  it('视觉请求使用视觉端点与模型，文本配置保持独立', () => {
    vi.stubEnv('REVIEW_BASE_URL', 'https://text.example/v1/')
    vi.stubEnv('REVIEW_API_KEY', 'text-key')
    vi.stubEnv('REVIEW_MODEL', 'text-model')
    vi.stubEnv('VISION_BASE_URL', 'https://vision.example/v1/')
    vi.stubEnv('VISION_API_KEY', 'vision-key')
    vi.stubEnv('VISION_MODEL', 'vision-model')
    expect(modelConfig()).toEqual({ baseUrl: 'https://text.example/v1', apiKey: 'text-key', model: 'text-model' })
    expect(modelConfig('vision')).toEqual({ baseUrl: 'https://vision.example/v1', apiKey: 'vision-key', model: 'vision-model' })
  })
})
