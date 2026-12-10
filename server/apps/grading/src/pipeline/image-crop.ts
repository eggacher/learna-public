/**
 * 按归一化题框从整页处理图裁出单题图。
 *
 * 为什么必须裁：切题供应商（百度）只给坐标、不给逐题裁图，原先每道题都发同一张
 * 整页图，靠「只看 y=55%–66% 这块」的文字提示让模型自己定位。实测出现漏题与串题
 * （某题内容被写进相邻题的框），根因就是模型在千像素级整页图上按百分比找不到边界。
 *
 * 余量与尺寸上限都用「相对自身」的比例，不按某一页的实测值调参，
 * 避免换成别的字号/分辨率就失效。
 */
import sharp from 'sharp'
import type { DetectedBox } from './ports'

/** 四周留白按框自身尺寸的 6%：切题框贴着笔画，太小会切掉字头字脚。 */
const PADDING_RATIO = 0.06
/** 留白下限（像素）：再窄的题框也留一点，避免边框线被切掉一半。 */
const MIN_PADDING_PX = 6
/** 单题长边上限：裁图只用于判一题，超过这个尺寸只是白烧图片 token。 */
const MAX_EDGE_PX = 1400
/** JPEG 质量：判题看图不追求出版级，85 在清晰度和体积间够用。 */
const JPEG_QUALITY = 85

export interface CroppedFrame {
  image: Buffer
  contentType: 'image/jpeg'
}

/**
 * 裁一题。任何一步失败都返回 null，由调用方退回整页图——
 * 裁图是提升准确率的手段，不该成为判题失败的原因。
 */
export async function cropFrame(page: Buffer, box: DetectedBox, padding = true): Promise<CroppedFrame | null> {
  try {
    const source = sharp(page, { failOn: 'none' })
    const meta = await source.metadata()
    if (!meta.width || !meta.height) return null

    const rect = toPixelRect(box, meta.width, meta.height, padding)
    if (!rect) return null

    const image = await source
      .clone()
      .extract(rect)
      .resize({ width: MAX_EDGE_PX, height: MAX_EDGE_PX, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: JPEG_QUALITY })
      .toBuffer()

    return image.length > 0 ? { image, contentType: 'image/jpeg' } : null
  } catch {
    return null
  }
}

/** 归一化百分比框（0–100）→ 像素矩形，留白后夹在图片范围内。 */
function toPixelRect(
  box: DetectedBox,
  pageWidth: number,
  pageHeight: number,
  padding: boolean,
): { left: number; top: number; width: number; height: number } | null {
  const boxWidth = (box.width / 100) * pageWidth
  const boxHeight = (box.height / 100) * pageHeight
  if (!(boxWidth >= 1) || !(boxHeight >= 1)) return null

  const padX = padding ? Math.max(MIN_PADDING_PX, boxWidth * PADDING_RATIO) : 0
  const padY = padding ? Math.max(MIN_PADDING_PX, boxHeight * PADDING_RATIO) : 0

  const left = clamp(Math.round((box.x / 100) * pageWidth - padX), 0, pageWidth - 1)
  const top = clamp(Math.round((box.y / 100) * pageHeight - padY), 0, pageHeight - 1)
  const right = clamp(Math.round(((box.x + box.width) / 100) * pageWidth + padX), left + 1, pageWidth)
  const bottom = clamp(Math.round(((box.y + box.height) / 100) * pageHeight + padY), top + 1, pageHeight)

  return { left, top, width: right - left, height: bottom - top }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}
