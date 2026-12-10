/** 模型只能收到独立拍题或明确裁成功的批改题框图。 */
import { describe, expect, it } from 'vitest'
import { QuestionImageService } from '../src/mistakes/question-image.service'

describe('模型题图来源', () => {
  it('拍照来源读取孩子自己的留档', async () => {
    const reads: string[] = []
    const service = new QuestionImageService(
      {} as never,
      {} as never,
      { read: async (key: string) => { reads.push(key); return { content: Buffer.from('photo'), contentType: 'image/jpeg' } } } as never,
    )
    const image = await service.readForModel('child', 'mistake', 'photos/child/photo.jpg')
    expect(image.content.toString()).toBe('photo')
    expect(reads).toEqual(['photos/child/photo.jpg'])
  })

  it('批改留档必须严格重裁，失败时不退回可能是整页的留档', async () => {
    const calls: unknown[][] = []
    const service = new QuestionImageService(
      { mistakeImageCopyJob: { findFirst: async () => ({ reportId: 'report', frameId: 'frame' }) } } as never,
      { fetchFrameImage: async (...args: unknown[]) => { calls.push(args); return null } } as never,
      { read: async () => { throw new Error('不能读取可能是整页的留档') } } as never,
    )
    await expect(service.readForModel('child', 'mistake', 'entries/child/mistake.jpg')).rejects.toThrow()
    expect(calls).toHaveLength(1)
    expect(calls[0]?.[4]).toEqual({ requireCrop: true })
  })

  it('拒绝其他孩子的图片键与没有来源记录的留档', async () => {
    const service = new QuestionImageService(
      { mistakeImageCopyJob: { findFirst: async () => null } } as never,
      {} as never,
      {} as never,
    )
    await expect(service.readForModel('child', 'mistake', 'photos/other/photo.jpg')).rejects.toThrow()
    await expect(service.readForModel('child', 'mistake', 'entries/child/mistake.jpg')).rejects.toThrow()
  })
})
