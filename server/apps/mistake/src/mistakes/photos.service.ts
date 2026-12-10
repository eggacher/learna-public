/**
 * 独立拍题收录（拍板 4 / AC-006）：上传 → 单题识别 → 孩子确认后走收录。
 *
 * 关键边界：识别只产出「题干 + 作答 + 是否有图」，不判定对错，
 * 也不产生 result=WRONG。这条链路不需要先被批改为错，也不能伪造成批改报告来源。
 */
import { Inject, Injectable } from '@nestjs/common'
import { ProblemError, newId } from '@server/http'
import sharp from 'sharp'
import { PrismaService } from '../prisma/prisma.module'
import { STORAGE, type StoragePort } from '../storage/storage.port'
import { photoKey } from '../storage/storage.keys'
import { runWithObservation } from '@server/llm'
import { LlmObservationService } from '../observability/llm-observation.service'
import { recognizeQuestion } from './providers/vision-recognizer'

const MAX_BYTES = 2_500_000
const SIGNED_URL_TTL_SEC = 600

@Injectable()
export class PhotosService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(STORAGE) private readonly storage: StoragePort,
    private readonly observation: LlmObservationService,
  ) {}

  async upload(
    childId: string,
    file: { buffer: Buffer; mimetype: string } | undefined,
  ): Promise<{ photoId: string; width: number | null; height: number | null }> {
    const buffer = file?.buffer
    if (!buffer?.length || buffer.length > MAX_BYTES) {
      throw new ProblemError(400, 'MISTAKE_PHOTO_INVALID', '请提供不超过 2.5 MB 的图片')
    }
    const contentType = detectImageType(buffer)
    if (!contentType) {
      throw new ProblemError(400, 'MISTAKE_PHOTO_INVALID', '只支持 JPEG 或 PNG 图片')
    }

    const photoId = newId()
    const key = photoKey(childId, photoId, contentType)
    await this.storage.put(key, buffer, contentType)
    // 尺寸读不出来不阻断上传：识别与展示都不强依赖它。
    const size = await readSize(buffer)
    await this.prisma.mistakePhoto.create({
      data: {
        id: photoId,
        childId,
        storageKey: key,
        contentType,
        byteSize: buffer.length,
        width: size?.width ?? null,
        height: size?.height ?? null,
      },
    })
    return { photoId, width: size?.width ?? null, height: size?.height ?? null }
  }

  async recognize(childId: string, photoId: string) {
    const photo = await this.prisma.mistakePhoto.findFirst({ where: { id: photoId, childId } })
    if (!photo) throw new ProblemError(404, 'MISTAKE_PHOTO_NOT_FOUND', '照片不存在')

    const { content, contentType } = await this.storage.read(photo.storageKey)
    // S19 P0：识别调用挂观测上下文，用照片 id 作 traceId（拍题没有消息 id）
    const recognized = await runWithObservation(
      { sink: this.observation, traceId: `mistake-photo:${photoId}` },
      () => recognizeQuestion({ image: content, contentType }),
    )

    return {
      question: recognized.question,
      studentAnswer: recognized.studentAnswer,
      subject: recognized.subject,
      hasDiagram: recognized.hasDiagram,
      // 置信度低时前端提供可编辑草稿，由孩子确认后再收录。
      confidence: recognized.confidence,
      imageUrl: this.storage.signedUrl(photo.storageKey, SIGNED_URL_TTL_SEC),
    }
  }
}

/** 只认真实字节：声明类型不可信，头字节对不上就拒绝。 */
function detectImageType(buffer: Buffer): 'image/jpeg' | 'image/png' | null {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg'
  }
  if (
    buffer.length >= 8 &&
    buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return 'image/png'
  }
  return null
}

async function readSize(buffer: Buffer): Promise<{ width: number; height: number } | null> {
  try {
    const meta = await sharp(buffer, { failOn: 'none' }).metadata()
    return meta.width && meta.height ? { width: meta.width, height: meta.height } : null
  } catch {
    return null
  }
}
