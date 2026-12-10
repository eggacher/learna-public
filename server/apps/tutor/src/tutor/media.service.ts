/**
 * 对话媒体：图片与录音上传。只认真实字节（声明类型不可信），
 * 存本地磁盘并登记 tutor_media；消息只引用 mediaId，地址在读取时签名。
 */
import { Inject, Injectable } from '@nestjs/common'
import { ProblemError, newId } from '@server/http'
import { PrismaService } from '../prisma/prisma.module'
import { STORAGE, type StoragePort } from '../storage/storage.port'
import { mediaKey } from '../storage/storage.keys'

/** 图片上限与 S4/S5 一致：2.5 MB 够一张题图，又不至于让上传在弱网里卡死。 */
export const MAX_IMAGE_BYTES = 2_500_000
/** 录音上限 5 MB：按住说话一般十几秒，m4a 远低于此，留足余量。 */
export const MAX_AUDIO_BYTES = 5_000_000
/** 图片签名有效期：消息列表每次拉取都会重新签名，10 分钟够一屏看完。 */
export const MEDIA_URL_TTL_SEC = 600

export interface UploadedFile {
  buffer: Buffer
  mimetype: string
}

@Injectable()
export class MediaService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(STORAGE) private readonly storage: StoragePort,
  ) {}

  async uploadImage(childId: string, file: UploadedFile | undefined): Promise<{ imageId: string }> {
    const buffer = file?.buffer
    if (!buffer?.length || buffer.length > MAX_IMAGE_BYTES) {
      throw new ProblemError(400, 'TUTOR_IMAGE_INVALID', '请提供不超过 2.5 MB 的图片')
    }
    const contentType = detectImageType(buffer)
    if (!contentType) {
      throw new ProblemError(400, 'TUTOR_IMAGE_INVALID', '只支持 JPEG 或 PNG 图片')
    }
    const mediaId = newId()
    const key = mediaKey('images', childId, mediaId, contentType)
    await this.storage.put(key, buffer, contentType)
    await this.prisma.tutorMedia.create({
      data: {
        mediaId,
        childId,
        kind: 'IMAGE',
        storageKey: key,
        contentType,
        byteSize: buffer.length,
      },
    })
    return { imageId: mediaId }
  }

  async uploadAudio(childId: string, file: UploadedFile | undefined): Promise<{ audioId: string }> {
    const buffer = file?.buffer
    if (!buffer?.length || buffer.length > MAX_AUDIO_BYTES) {
      throw new ProblemError(413, 'TUTOR_AUDIO_TOO_LARGE', '录音超过 5 MB，请缩短再试')
    }
    const contentType = detectAudioType(buffer)
    if (!contentType) {
      throw new ProblemError(400, 'TUTOR_AUDIO_INVALID', '只支持 m4a、mp3、wav 或 ogg 录音')
    }
    const mediaId = newId()
    const key = mediaKey('audio', childId, mediaId, contentType)
    await this.storage.put(key, buffer, contentType)
    await this.prisma.tutorMedia.create({
      data: {
        mediaId,
        childId,
        kind: 'AUDIO',
        storageKey: key,
        contentType,
        byteSize: buffer.length,
      },
    })
    return { audioId: mediaId }
  }

  /** 发消息时校验图片归属：别人的图、非图片、已删除都按「图片无效」处理，不泄漏存在性。 */
  async requireImage(childId: string, imageId: string): Promise<void> {
    const media = await this.prisma.tutorMedia.findFirst({
      where: { mediaId: imageId, childId, kind: 'IMAGE' },
      select: { mediaId: true },
    })
    if (!media) throw new ProblemError(400, 'TUTOR_IMAGE_INVALID', '图片无效，请重新拍摄')
  }

  /** 转写前取录音行：已有转写就直接返回草稿，不再调供应商。 */
  async getAudio(childId: string, audioId: string) {
    const media = await this.prisma.tutorMedia.findFirst({
      where: { mediaId: audioId, childId, kind: 'AUDIO' },
    })
    if (!media) throw new ProblemError(404, 'TUTOR_AUDIO_NOT_FOUND', '录音不存在')
    return media
  }

  async requireAudio(childId: string, audioId: string): Promise<void> {
    const media = await this.prisma.tutorMedia.findFirst({
      where: { mediaId: audioId, childId, kind: 'AUDIO' },
      select: { mediaId: true },
    })
    if (!media) throw new ProblemError(400, 'TUTOR_AUDIO_INVALID', '录音无效，请重新录制')
  }

  /** 批量取图片签名地址：消息列表一次查询，不按条回查（长会话会变成 N+1）。 */
  async imageUrls(childId: string, imageIds: string[]): Promise<Map<string, string>> {
    const urls = new Map<string, string>()
    if (imageIds.length === 0) return urls
    const rows = await this.prisma.tutorMedia.findMany({
      where: { childId, mediaId: { in: imageIds }, kind: 'IMAGE' },
      select: { mediaId: true, storageKey: true },
    })
    for (const row of rows) {
      urls.set(row.mediaId, this.storage.signedUrl(row.storageKey, MEDIA_URL_TTL_SEC))
    }
    return urls
  }

  /** 转写需要原始录音字节；不存在时抛 404，由语音步骤给出明确失败码。 */
  async readAudio(childId: string, audioId: string): Promise<{ content: Buffer; contentType: string }> {
    const media = await this.getAudio(childId, audioId)
    return this.storage.read(media.storageKey)
  }

  /** 多模态生成需要原始题图字节；不存在时抛 404，由生成步骤降级处理。 */
  async readImage(childId: string, imageId: string): Promise<{ content: Buffer; contentType: string }> {
    const media = await this.prisma.tutorMedia.findFirst({
      where: { mediaId: imageId, childId, kind: 'IMAGE' },
    })
    if (!media) throw new ProblemError(404, 'TUTOR_IMAGE_NOT_FOUND', '图片不存在')
    return this.storage.read(media.storageKey)
  }
}

/** 只认真实字节：头字节对不上就拒绝，声明的 mimetype 不作数。 */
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

/**
 * 录音容器识别：expo-av 默认给 m4a（ISO BMFF），安卓个别机型给 ogg/wav。
 * mp4 家族第 4–8 字节是 'ftyp'，据此认 m4a，比看扩展名可靠。
 */
function detectAudioType(buffer: Buffer): string | null {
  if (buffer.length >= 12 && buffer.subarray(4, 8).toString('ascii') === 'ftyp') return 'audio/mp4'
  if (buffer.length >= 4 && buffer.subarray(0, 4).toString('ascii') === 'RIFF') return 'audio/wav'
  if (buffer.length >= 4 && buffer.subarray(0, 4).toString('ascii') === 'OggS') return 'audio/ogg'
  if (buffer.length >= 3 && buffer.subarray(0, 3).toString('ascii') === 'ID3') return 'audio/mpeg'
  if (buffer.length >= 2 && buffer[0] === 0xff && (buffer[1]! & 0xe0) === 0xe0) return 'audio/mpeg'
  return null
}
