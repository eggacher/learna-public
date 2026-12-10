/**
 * 上传图片校验：只认真实字节（不信任 Content-Type 与文件名）。
 * 首版接受 JPEG/PNG；尺寸上限按 S4 拍板（最长边 2560、2.5 MiB）留出余量。
 */
import { ProblemError } from '@server/http'

export const MAX_IMAGE_BYTES = 2_500_000
/** 客户端承诺最长边 2560；放宽到 4096 容忍客户端未压缩的情况，超出直接拒绝。 */
export const MAX_IMAGE_EDGE = 4096
export const MIN_IMAGE_EDGE = 200

export interface ImageInfo {
  contentType: 'image/jpeg' | 'image/png'
  width: number
  height: number
}

const JPEG_SOI = 0xffd8
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

function jpegSize(buffer: Buffer): { width: number; height: number } | null {
  let offset = 2
  while (offset + 9 < buffer.length) {
    if (buffer[offset] !== 0xff) {
      offset += 1
      continue
    }
    const marker = buffer[offset + 1]!
    // SOF0–SOF15（排除 DHT/JPG/DAC 等非 SOF 标记）
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const height = buffer.readUInt16BE(offset + 5)
      const width = buffer.readUInt16BE(offset + 7)
      return width > 0 && height > 0 ? { width, height } : null
    }
    const segmentLength = buffer.readUInt16BE(offset + 2)
    if (segmentLength < 2) return null
    offset += 2 + segmentLength
  }
  return null
}

function pngSize(buffer: Buffer): { width: number; height: number } | null {
  // IHDR 紧跟签名，长度 13 字节，宽高各占 4 字节大端
  if (buffer.length < 24) return null
  const width = buffer.readUInt32BE(16)
  const height = buffer.readUInt32BE(20)
  return width > 0 && height > 0 ? { width, height } : null
}

/**
 * 只嗅探尺寸，不做校验、不抛异常：
 * 流水线需要用它把切题返回的像素坐标换算成契约要求的百分比坐标。
 */
export function sniffImageSize(content: Buffer | undefined): { width: number; height: number; contentType: string } | null {
  if (!content || content.length < 2) return null
  if (content.readUInt16BE(0) === JPEG_SOI) {
    const size = jpegSize(content)
    return size ? { ...size, contentType: 'image/jpeg' } : null
  }
  if (content.length >= 8 && content.subarray(0, 8).equals(PNG_SIGNATURE)) {
    const size = pngSize(content)
    return size ? { ...size, contentType: 'image/png' } : null
  }
  return null
}

/** 校验并返回真实格式与尺寸；任何不合规都转成固定 problem 码。 */
export function inspectImage(content: Buffer | undefined): ImageInfo {
  if (!content || content.length === 0) {
    throw new ProblemError(400, 'GRADING_IMAGE_INVALID', '请提供图片')
  }
  if (content.length > MAX_IMAGE_BYTES) {
    throw new ProblemError(400, 'GRADING_IMAGE_TOO_LARGE', '图片超过 2.5 MB，请压缩后重试')
  }

  let contentType: ImageInfo['contentType']
  let size: { width: number; height: number } | null
  if (content.length >= 2 && content.readUInt16BE(0) === JPEG_SOI) {
    contentType = 'image/jpeg'
    size = jpegSize(content)
  } else if (content.length >= 8 && content.subarray(0, 8).equals(PNG_SIGNATURE)) {
    contentType = 'image/png'
    size = pngSize(content)
  } else {
    throw new ProblemError(400, 'GRADING_IMAGE_INVALID', '只支持 JPEG 或 PNG 图片')
  }

  if (!size) {
    throw new ProblemError(400, 'GRADING_IMAGE_INVALID', '图片文件已损坏或格式不受支持')
  }
  const longest = Math.max(size.width, size.height)
  const shortest = Math.min(size.width, size.height)
  if (longest > MAX_IMAGE_EDGE || shortest < MIN_IMAGE_EDGE) {
    throw new ProblemError(400, 'GRADING_IMAGE_INVALID', '图片尺寸不合适，请重新拍摄')
  }
  return { contentType, width: size.width, height: size.height }
}
