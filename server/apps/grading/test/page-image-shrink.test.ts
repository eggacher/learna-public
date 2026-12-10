/** 整页图瘦身：只压「给模型当上下文」的那张图，失败必须原样放行。 */
import { describe, expect, it } from 'vitest'
import sharp from 'sharp'
import { PNG_BYTES } from './pipeline-fixtures'
import { shrinkPageImage } from '../src/pipeline/providers/vision-llm.provider'

describe('整页图降采样', () => {
  it('超大图压到长边上限内并转 JPEG', async () => {
    // 构造 3200×2400 的输入：fixture 只保证是真 PNG，尺寸在这里现场生成。
    const big = await sharp({
      create: { width: 3200, height: 2400, channels: 3, background: 'white' },
    }).png().toBuffer()
    const shrunk = await shrinkPageImage(big, 'image/png', 2_000)
    expect(shrunk.contentType).toBe('image/jpeg')
    const meta = await sharp(shrunk.image).metadata()
    expect(meta.format).toBe('jpeg')
    expect(Math.max(meta.width ?? 0, meta.height ?? 0)).toBeLessThanOrEqual(2_000)
    expect(shrunk.image.length).toBeLessThan(big.length)
  })

  it('小于上限的图保持原尺寸，只转格式不放大', async () => {
    const meta = await sharp(PNG_BYTES).metadata()
    const shrunk = await shrinkPageImage(PNG_BYTES, 'image/png', 4_000)
    const shrunkMeta = await sharp(shrunk.image).metadata()
    expect(shrunkMeta.width).toBe(meta.width)
    expect(shrunkMeta.height).toBe(meta.height)
  })

  it('坏图原样放行，不让瘦身变成判题失败的原因', async () => {
    const garbage = Buffer.from('这不是图片')
    const shrunk = await shrinkPageImage(garbage, 'image/jpeg', 2_000)
    expect(shrunk.image).toBe(garbage)
    expect(shrunk.contentType).toBe('image/jpeg')
  })
})
