/**
 * 纸面作答照片：真实字节校验后才落库（声明类型不可信），私有存储 + 短时效签名读取。
 * 与 grading/mistake 的上传同构，生产换 OSS 只换存储适配器。
 */
import { Inject, Injectable } from '@nestjs/common'
import { ProblemError, newId } from '@server/http'
import { PrismaService } from '../prisma/prisma.module'
import { answerImageKey } from '../storage/storage.keys'
import { STORAGE, type StoragePort } from '../storage/storage.port'

const MAX_BYTES = 2_500_000

@Injectable()
export class ReviewImagesService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(STORAGE) private readonly storage: StoragePort,
  ) {}

  async upload(childId: string, file: { buffer: Buffer; mimetype: string } | undefined) {
    const buffer = file?.buffer
    if (!buffer?.length || buffer.length > MAX_BYTES) {
      throw new ProblemError(400, 'REVIEW_IMAGE_INVALID', '请提供不超过 2.5 MB 的图片')
    }
    const contentType = detectImageType(buffer)
    if (!contentType) {
      throw new ProblemError(400, 'REVIEW_IMAGE_INVALID', '只支持 JPEG 或 PNG 图片')
    }

    const imageId = newId()
    const key = answerImageKey(childId, imageId, contentType)
    await this.storage.put(key, buffer, contentType)
    await this.prisma.reviewImage.create({
      data: { id: imageId, childId, storageKey: key, contentType, byteSize: buffer.length },
    })
    return { imageId }
  }

  /** 详情里的作答照片地址：签名即凭据，过期后重新查详情换新地址。 */
  async signedUrlOf(childId: string, imageId: string): Promise<string | null> {
    const image = await this.prisma.reviewImage.findFirst({ where: { id: imageId, childId } })
    if (!image) return null
    return this.storage.signedUrl(image.storageKey, 600)
  }
}

/** 只认真实字节：头字节对不上就拒绝，避免把声明成图片的可执行文件存进去。 */
export function detectImageType(buffer: Buffer): 'image/jpeg' | 'image/png' | null {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg'
  }
  const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  if (buffer.length >= 8 && pngSignature.every((byte, index) => buffer[index] === byte)) {
    return 'image/png'
  }
  return null
}
