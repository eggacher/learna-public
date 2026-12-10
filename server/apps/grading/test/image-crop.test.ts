/** 逐题裁图：留白夹在页面内、长边受限、坏框与坏图都退回 null（由调用方用整页图兜底）。 */
import { describe, expect, it } from 'vitest'
import sharp from 'sharp'
import { cropFrame } from '../src/pipeline/image-crop'

const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height })

/** 造一张纯色整页图，只关心尺寸与可解码，不关心内容。 */
async function pageImage(width: number, height: number): Promise<Buffer> {
  return sharp({
    create: { width, height, channels: 3, background: { r: 255, g: 255, b: 255 } },
  })
    .jpeg()
    .toBuffer()
}

describe('逐题裁图', () => {
  it('按框裁出对应区域，并带出合法 JPEG', async () => {
    const page = await pageImage(1000, 2000)
    const cropped = await cropFrame(page, box(10, 20, 80, 30))
    expect(cropped).not.toBe(null)
    expect(cropped!.contentType).toBe('image/jpeg')

    // 框本身 800x600 像素，加 6% 留白后略大；不该超过页面，也不该退化成整页。
    const meta = await sharp(cropped!.image).metadata()
    expect(meta.width).toBeGreaterThan(800)
    expect(meta.width).toBeLessThanOrEqual(1000)
    expect(meta.height).toBeGreaterThan(600)
    expect(meta.height).toBeLessThanOrEqual(2000)
  })

  it('整页框（0–100）就是整页，留白不会越界', async () => {
    const page = await pageImage(600, 900)
    const cropped = await cropFrame(page, box(0, 0, 100, 100))
    const meta = await sharp(cropped!.image).metadata()
    expect(meta.width).toBe(600)
    expect(meta.height).toBe(900)
  })

  it('贴边题框的留白被夹紧，不产生非法矩形', async () => {
    const page = await pageImage(500, 500)
    const cropped = await cropFrame(page, box(0, 0, 20, 20))
    expect(cropped).not.toBe(null)
    const meta = await sharp(cropped!.image).metadata()
    expect(meta.width).toBeGreaterThan(0)
    expect(meta.height).toBeGreaterThan(0)
  })

  it('长边超过上限时等比缩小', async () => {
    const page = await pageImage(3000, 4000)
    const cropped = await cropFrame(page, box(0, 0, 100, 100))
    const meta = await sharp(cropped!.image).metadata()
    expect(Math.max(meta.width ?? 0, meta.height ?? 0)).toBeLessThanOrEqual(1400)
  })

  it('零面积框与不可解码图片返回 null，由调用方退回整页图', async () => {
    const page = await pageImage(400, 400)
    expect(await cropFrame(page, box(10, 10, 0, 30))).toBe(null)
    expect(await cropFrame(Buffer.from('not an image'), box(10, 10, 30, 30))).toBe(null)
  })
})
