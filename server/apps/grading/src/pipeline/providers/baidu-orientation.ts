/** 先落实EXIF，再根据文字方向旋转像素；所有后续坐标都属于转正后的图片。 */
import sharp from 'sharp'
import { logger } from '@server/log'
import { GradingProviderError } from '../ports'
import type { BaiduPostForm } from './baidu-preprocess'
import { asRecord } from '../unknown-record'

const ORIENTATION_URL = 'https://aip.baidubce.com/rest/2.0/ocr/v1/general_basic'

export async function orientDocument(image: Buffer, postForm: BaiduPostForm, deadline: number) {
  const metadata = await sharp(image).metadata()
  const normalized = metadata.orientation && metadata.orientation !== 1
    ? await sharp(image).autoOrient().jpeg({ quality: 95 }).toBuffer() : image
  async function detect(bytes: Buffer): Promise<number> {
    const body = asRecord(await postForm(ORIENTATION_URL, {
      image: bytes.toString('base64'), detect_direction: 'true', language_type: 'CHN_ENG',
    }, 'baidu-orientation', deadline))
    const direction = body?.direction
    if (body?.error_code !== undefined || typeof direction !== 'number' || ![0, 1, 2, 3].includes(direction) ||
      !Array.isArray(body?.words_result) || body.words_result.length === 0) {
      throw new GradingProviderError('BAD_RESPONSE', 'baidu-orientation', '无法确定文字方向，请检查照片方向与清晰度')
    }
    return direction
  }
  const direction = await detect(normalized)
  // 百度描述输入相对正向的逆时针角度；sharp使用顺时针角度，因此直接乘90抵消。
  const rotation = direction * 90
  const oriented = rotation === 0 ? normalized : await sharp(normalized).rotate(rotation).jpeg({ quality: 95 }).toBuffer()
  if (rotation !== 0 && await detect(oriented) !== 0) {
    throw new GradingProviderError('BAD_RESPONSE', 'baidu-orientation', '旋转后文字方向仍未确认')
  }
  logger.info('[grading] 文字方向确认', JSON.stringify({ rotation, exifNormalized: normalized !== image }))
  return { image: oriented, rotation, exifNormalized: normalized !== image }
}
