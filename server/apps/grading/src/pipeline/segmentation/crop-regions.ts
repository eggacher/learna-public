/** 将一题的多个区域逐段拼成题图，共同材料在前；不取吞入邻题的外接大框。 */
import sharp from 'sharp'
import type { FrameRegions } from './frame-regions'
import { cropFrame, type CroppedFrame } from '../image-crop'
import { GradingProviderError } from '../ports'
import { cropConnectedRegions } from './connected-regions'

export async function cropQuestionRegions(page: Buffer, input: FrameRegions): Promise<CroppedFrame> {
  const parts: Buffer[] = []
  for (const box of input.materials) {
    const crop = await cropFrame(page, box, false)
    if (!crop) {
      throw new GradingProviderError('BAD_RESPONSE', 'papercut', '题目区域裁图失败')
    }
    parts.push(crop.image)
  }
  parts.push(...await cropConnectedRegions(page, input.regions))
  if (parts.length === 0) {
    throw new GradingProviderError('BAD_RESPONSE', 'papercut', '题目区域为空')
  }
  const metadata = await Promise.all(parts.map((part) => sharp(part).metadata()))
  const width = Math.max(...metadata.map((part) => part.width ?? 0))
  const height = metadata.reduce((sum, part) => sum + (part.height ?? 0) + 16, 0)
  if (height * width > 40_000_000) {
    throw new GradingProviderError('REJECTED', 'papercut', '单题区域图过大')
  }
  let top = 0
  const composite = parts.map((input, index) => {
    const result = { input, top, left: 0 }
    top += (metadata[index]!.height ?? 0) + 16
    return result
  })
  return { image: await sharp({ create: { width, height, channels: 3, background: 'white' } })
    .composite(composite).jpeg({ quality: 90 }).toBuffer(), contentType: 'image/jpeg' }
}
