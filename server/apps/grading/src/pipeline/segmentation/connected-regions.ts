/** 将横向相邻的正文区域按原图位置合成；不引入未选区域的像素。 */
import sharp from 'sharp'
import type { DetectedBox } from '../ports'
import { GradingProviderError } from '../ports'

interface PixelRegion {
  left: number
  top: number
  width: number
  height: number
}

function toPixelRegion(box: DetectedBox, pageWidth: number, pageHeight: number): PixelRegion {
  const clamp = (value: number, minimum: number, maximum: number) => Math.min(maximum, Math.max(minimum, value))
  const left = clamp(Math.round(box.x * pageWidth / 100), 0, pageWidth - 1)
  const top = clamp(Math.round(box.y * pageHeight / 100), 0, pageHeight - 1)
  const right = clamp(Math.round((box.x + box.width) * pageWidth / 100), left + 1, pageWidth)
  const bottom = clamp(Math.round((box.y + box.height) * pageHeight / 100), top + 1, pageHeight)
  if (![left, top, right, bottom].every(Number.isFinite) || box.width * pageWidth < 100 || box.height * pageHeight < 100) {
    throw new GradingProviderError('BAD_RESPONSE', 'papercut', '题目区域裁图失败')
  }
  return { left, top, width: right - left, height: bottom - top }
}

function touchesHorizontally(first: PixelRegion, second: PixelRegion): boolean {
  const verticalOverlap = Math.min(first.top + first.height, second.top + second.height) - Math.max(first.top, second.top)
  const horizontalGap = Math.max(first.left, second.left) - Math.min(first.left + first.width, second.left + second.width)
  // 一像素容差仅消除百分比转整数时的舍入误差。
  return verticalOverlap > 0 && horizontalGap <= 1
}

function groupConnectedRegions(regions: PixelRegion[]): PixelRegion[][] {
  const groups: { order: number; regions: PixelRegion[] }[] = []
  for (const [regionIndex, region] of regions.entries()) {
    const joined = [region]
    let order = regionIndex
    let found = true
    while (found) {
      found = false
      for (let index = groups.length - 1; index >= 0; index -= 1) {
        const group = groups[index]!
        if (group.regions.some((candidate) => joined.some((item) => touchesHorizontally(item, candidate)))) {
          joined.push(...group.regions)
          order = Math.min(order, group.order)
          groups.splice(index, 1)
          found = true
        }
      }
    }
    groups.push({ order, regions: joined })
  }
  return groups.sort((first, second) => first.order - second.order).map((group) => group.regions)
}

export async function cropConnectedRegions(page: Buffer, boxes: DetectedBox[]): Promise<Buffer[]> {
  const metadata = await sharp(page).metadata()
  if (!metadata.width || !metadata.height) {
    throw new GradingProviderError('BAD_RESPONSE', 'papercut', '题目区域裁图失败')
  }
  const pageWidth = metadata.width
  const pageHeight = metadata.height
  const regions = boxes.map((box) => toPixelRegion(box, pageWidth, pageHeight))
  const output: Buffer[] = []
  for (const group of groupConnectedRegions(regions)) {
    const left = Math.min(...group.map((region) => region.left))
    const top = Math.min(...group.map((region) => region.top))
    const width = Math.max(...group.map((region) => region.left + region.width)) - left
    const height = Math.max(...group.map((region) => region.top + region.height)) - top
    if (width * height > 40_000_000) {
      throw new GradingProviderError('REJECTED', 'papercut', '单题区域图过大')
    }
    const layers = await Promise.all(group.map(async (region) => ({
      input: await sharp(page).extract(region).png().toBuffer(),
      left: region.left - left,
      top: region.top - top,
    })))
    // 白底只覆盖未选中的空间，不能从原图截取外接框，否则会带入邻题。
    // 合成与缩放必须分两步：sharp 会把 resize 提到 composite 之前执行，
    // 同一管道里先 resize 再贴图，通栏题区（画布宽 > 1400）会先把画布缩到 1400，
    // 随后贴不上原尺寸图层，报「Image to composite must have same dimensions or smaller」。
    const composed = await sharp({ create: { width, height, channels: 3, background: 'white' } })
      .composite(layers).png().toBuffer()
    const image = await sharp(composed)
      .resize({ width: 1400, height: 1400, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 85 }).toBuffer()
    output.push(image)
  }
  return output
}
