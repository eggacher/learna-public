/** 百度单次检测并矫正增强：校验返回的角点与处理图，失败不回退伪处理图。 */
import { sniffImageSize } from '../../grading/image-validation'
import { GradingProviderError, type ImageProcessorPort } from '../ports'

const CROP_URL = 'https://aip.baidubce.com/rest/2.0/ocr/v1/doc_crop_enhance_v2'
const MAX_ENCODED_BYTES = 4 * 1024 * 1024
const MAX_PROCESSED_BYTES = 16 * 1024 * 1024

export type BaiduPostForm = (
  url: string, params: Record<string, string>, provider: string, deadline?: number,
) => Promise<unknown>

interface Point {
  x: number
  y: number
}

/** 校验原图四角，避免使用主体范围明显错误的矫正图。 */
function requireCorners(value: unknown, width: number, height: number): boolean {
  // 检测器边缘存在小幅外推误差；按各轴2%且最多24px限制，不能无限夹紧错误主体。
  const toleranceX = Math.min(24, width * 0.02)
  const toleranceY = Math.min(24, height * 0.02)
  let clamped = false
  if (!Array.isArray(value) || value.length !== 4) {
    throw new GradingProviderError('BAD_RESPONSE', 'baidu-crop', '没有检测到四个纸张边角')
  }
  const points = value.map((point: unknown): Point => {
    if (!point || typeof point !== 'object' || !('x' in point) || !('y' in point)
      || typeof point.x !== 'number' || typeof point.y !== 'number'
      || !Number.isFinite(point.x) || !Number.isFinite(point.y)
      || point.x < -toleranceX || point.y < -toleranceY || point.x > width + toleranceX || point.y > height + toleranceY) {
      throw new GradingProviderError('BAD_RESPONSE', 'baidu-crop', '纸张边角坐标无效')
    }
    const x = Math.max(0, Math.min(width, point.x))
    const y = Math.max(0, Math.min(height, point.y))
    clamped ||= x !== point.x || y !== point.y
    return { x, y }
  })
  const crosses = points.map((point, index) => {
    const next = points[(index + 1) % 4]!
    const after = points[(index + 2) % 4]!
    return (next.x - point.x) * (after.y - next.y) - (next.y - point.y) * (after.x - next.x)
  })
  const area = Math.abs(points.reduce((sum, point, index) => {
    const next = points[(index + 1) % 4]!
    return sum + point.x * next.y - point.y * next.x
  }, 0)) / 2
  if (!(crosses.every((cross) => cross > 0) || crosses.every((cross) => cross < 0))
    || area < width * height * 0.25) {
    throw new GradingProviderError('BAD_RESPONSE', 'baidu-crop', '纸张边角退化或覆盖范围不足')
  }
  return clamped
}

function requireImage(encoded: unknown): { image: Buffer; contentType: string } {
  if (typeof encoded !== 'string' || !encoded || encoded.length > Math.ceil(MAX_PROCESSED_BYTES / 3) * 4
    || encoded.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
    throw new GradingProviderError('BAD_RESPONSE', 'baidu-crop', '处理图编码无效')
  }
  const image = Buffer.from(encoded, 'base64')
  const size = sniffImageSize(image)
  // 只接受可识别的 JPEG/PNG 并检查结束标记，不能把非图片 Base64 当作成功。
  const complete = size?.contentType === 'image/jpeg'
    ? image.subarray(-2).equals(Buffer.from([0xff, 0xd9]))
    : image.subarray(-12).equals(Buffer.from([0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130]))
  if (!size || !complete || image.length > MAX_PROCESSED_BYTES || image.toString('base64') !== encoded) {
    throw new GradingProviderError('BAD_RESPONSE', 'baidu-crop', '处理图损坏或不是有效图片')
  }
  return { image, contentType: size.contentType }
}

function requireBody(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new GradingProviderError('BAD_RESPONSE', 'baidu-crop', '供应商响应格式无效')
  }
  if ('error_code' in value) {
    throw new GradingProviderError('UNAVAILABLE', 'baidu-crop', '供应商未完成矫正增强')
  }
  return value as Record<string, unknown>
}

export function createBaiduPreprocessor(postForm: BaiduPostForm, timeoutMs: number): ImageProcessorPort {
  return {
    async preprocess({ image }) {
      const deadline = Date.now() + timeoutMs
      const size = sniffImageSize(image)
      if (!size || Math.min(size.width, size.height) < 15 || Math.max(size.width, size.height) > 4096) {
        throw new GradingProviderError('REJECTED', 'baidu-crop', '原图尺寸或格式不适合矫正')
      }
      const encoded = image.toString('base64')
      if (Buffer.byteLength(encodeURIComponent(encoded)) > MAX_ENCODED_BYTES) {
        throw new GradingProviderError('REJECTED', 'baidu-crop', '原图编码超过供应商限制')
      }
      // 百度文档对 scan_type=2 是否必须传 points 存在歧义，使用默认检测并矫正模式。
      const corrected = requireBody(await postForm(CROP_URL, {
        image: encoded,
        enhance_type: '1', enable_deshadow: '1', enable_bw: '0', enable_ori: '1',
      }, 'baidu-crop', deadline))
      const clamped = requireCorners(corrected.points, size.width, size.height)
      // 仅对返回角点作本地校验收敛，不改变供应商已生成的处理图。
      return { ...requireImage(corrected.image_processed), code: clamped ? 'baidu-v2-c-corners-clamped' : 'baidu-v2-c' }
    },
  }
}
