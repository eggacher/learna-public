/** 上传图片校验：只认真实字节，不信任 Content-Type 与文件名。 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { inspectImage, MAX_IMAGE_BYTES } from '../src/grading/image-validation'

const fixture = (name: string): Buffer => readFileSync(join(__dirname, 'fixtures', name))

describe('图片校验', () => {
  it('真实 PNG 能读出格式与尺寸', () => {
    const info = inspectImage(fixture('page.png'))
    expect(info).toEqual({ contentType: 'image/png', width: 640, height: 860 })
  })

  it('真实 JPEG 能读出格式与尺寸', () => {
    const info = inspectImage(fixture('page.jpg'))
    expect(info.contentType).toBe('image/jpeg')
    expect(info.width).toBe(640)
    expect(info.height).toBe(860)
  })

  it('空内容按无效图片拒绝', () => {
    expect(() => inspectImage(Buffer.alloc(0))).toThrowError(/GRADING_IMAGE_INVALID/)
    expect(() => inspectImage(undefined)).toThrowError(/GRADING_IMAGE_INVALID/)
  })

  it('超限大小先于格式判断被拒绝', () => {
    const huge = Buffer.concat([fixture('page.png'), Buffer.alloc(MAX_IMAGE_BYTES)])
    expect(() => inspectImage(huge)).toThrowError(/GRADING_IMAGE_TOO_LARGE/)
  })

  it('伪装成 JPEG 的文本被拒绝', () => {
    expect(() => inspectImage(Buffer.from('not an image at all'))).toThrowError(/GRADING_IMAGE_INVALID/)
  })

  it('只有 JPEG 头没有 SOF 的截断文件被拒绝', () => {
    // SOI 之后直接结束：解析不出宽高，不能当成合法图片存进来。
    expect(() => inspectImage(Buffer.from([0xff, 0xd8, 0xff, 0xd9]))).toThrowError(/GRADING_IMAGE_INVALID/)
  })

  it('PNG 签名正确但 IHDR 缺失被拒绝', () => {
    const truncated = fixture('page.png').subarray(0, 16)
    expect(() => inspectImage(truncated)).toThrowError(/GRADING_IMAGE_INVALID/)
  })
})
