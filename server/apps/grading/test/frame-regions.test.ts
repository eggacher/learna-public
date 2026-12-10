/** 多区域正文与材料不能退化成吞入邻题的外接矩形。 */
import { expect, it } from 'vitest'
import sharp from 'sharp'
import { readFrameRegions } from '../src/pipeline/segmentation/frame-regions'
import { cropQuestionRegions } from '../src/pipeline/segmentation/crop-regions'
const box = { x: 0, y: 0, width: 20, height: 20 }
it('历史记录兼容单框', () => {
  expect(readFrameRegions(null, box)).toEqual({ regions: [box], materials: [] })
})
it('非法区域拒绝而非丢弃', () => {
  expect(() => readFrameRegions({ regions: [{ ...box, width: 101 }], materials: [] }, box)).toThrow('FRAME_REGIONS_INVALID')
})
it('分离的正文与共同材料逐段拼图，不夹入中间黑色邻题', async () => {
  const page = await sharp({ create: { width: 200, height: 200, channels: 3, background: 'white' } })
    .composite([{ input: await sharp({ create: { width: 80, height: 80, channels: 3, background: 'black' } }).png().toBuffer(), left: 60, top: 60 }]).png().toBuffer()
  const result = await cropQuestionRegions(page, { regions: [box, { x: 80, y: 80, width: 20, height: 20 }], materials: [] })
  const statistics = await sharp(result.image).stats()
  expect(statistics.channels[0]!.mean).toBeGreaterThan(250)
})

it('相邻正文片段保持原始相对位置，空白区域不引入邻题', async () => {
  const black = await sharp({ create: { width: 50, height: 4, channels: 3, background: 'black' } }).png().toBuffer()
  const unrelated = await sharp({ create: { width: 12, height: 8, channels: 3, background: 'black' } }).png().toBuffer()
  const page = await sharp({ create: { width: 100, height: 100, channels: 3, background: 'white' } })
    .composite([{ input: black, left: 30, top: 48 }, { input: unrelated, left: 55, top: 25 }]).png().toBuffer()
  const result = await cropQuestionRegions(page, { regions: [
    { x: 0, y: 20, width: 50, height: 60 },
    { x: 50, y: 40, width: 20, height: 20 },
  ], materials: [] })
  const { data, info } = await sharp(result.image).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const pixel = (x: number, y: number) => data[(y * info.width + x) * info.channels]!
  expect(info.width).toBe(70)
  expect(pixel(45, 29)).toBeLessThan(50)
  expect(pixel(55, 29)).toBeLessThan(50)
  expect(pixel(60, 8)).toBeGreaterThan(230)
})

// 通栏题区（宽 1928 > 1400 缩图上限）曾让合成与缩图挤在同一管道里崩掉，
// 产线表现为整份作业报 INTERNAL_ERROR（detail: Image to composite must have same dimensions or smaller）。
it('通栏题区超出缩图上限时仍能裁出单题图', async () => {
  const page = await sharp({ create: { width: 1928, height: 2504, channels: 3, background: 'white' } }).png().toBuffer()
  const result = await cropQuestionRegions(page, {
    regions: [{ x: 0, y: 22.32, width: 100, height: 33.67 }],
    materials: [],
  })
  const metadata = await sharp(result.image).metadata()
  expect(metadata.width).toBe(1400)
  expect(metadata.height).toBeLessThanOrEqual(1400)
})
