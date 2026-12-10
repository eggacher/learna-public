/** 带图出题要求严格裁图，旧留档调用仍可回退整页。 */
import { describe, expect, it } from 'vitest'
import { GradingInternalController } from '../src/grading/internal.controller'

describe('批改题框严格裁图', () => {
  it('裁图失败时严格调用拒绝，普通留档调用保持原回退行为', async () => {
    const invalidPage = Buffer.from('无法裁剪的图片')
    const frame = {
      bboxX: 0, bboxY: 0, bboxWidth: 100, bboxHeight: 100, contentRegions: null,
      report: { processedStorageKey: null, image: { storageKey: 'page.png' } },
    }
    const controller = new GradingInternalController(
      { questionFrame: { findFirst: async () => frame } } as never,
      { read: async () => ({ content: invalidPage, contentType: 'image/png' }) } as never,
    )
    const request = { headers: { 'x-internal-token': process.env.INTERNAL_TOKEN ?? 'dev-internal-change-me' } } as never
    let returned: Buffer | undefined
    const response = {
      status: () => response,
      type: () => response,
      send: (body: Buffer) => { returned = body },
    } as never
    await expect(controller.frameImage('child', 'report', 'frame', '1', request, response)).rejects.toThrow()
    await controller.frameImage('child', 'report', 'frame', undefined, request, response)
    expect(returned).toEqual(invalidPage)
  })
})
