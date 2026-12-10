/**
 * 图片入库：先存文件再写行，行写失败时文件成为孤立对象（由清理规则回收），
 * 反过来写行成功而文件缺失会让报告永远读不到图，故顺序不可颠倒。
 */
import { Inject, Injectable } from '@nestjs/common'
import { ProblemError, newId } from '@server/http'
import { PrismaService } from '../prisma/prisma.module'
import { STORAGE, type StoragePort } from '../storage/storage.port'
import { imageKey } from '../storage/storage.keys'
import { inspectImage } from './image-validation'

@Injectable()
export class ImagesService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(STORAGE) private readonly storage: StoragePort,
  ) {}

  async upload(
    childId: string,
    file: { buffer: Buffer } | undefined,
  ): Promise<{ imageId: string; width: number | null; height: number | null }> {
    const info = inspectImage(file?.buffer)
    const imageId = newId()
    // 存储键按孩子分目录，便于按孩子导出或删除，也避免单目录文件过多。
    const key = this.storage.keyForWrite(imageKey(childId, imageId, info.contentType))
    await this.storage.put(key, file!.buffer, info.contentType)
    await this.prisma.gradingImage.create({
      data: {
        id: imageId,
        childId,
        storageKey: key,
        contentType: info.contentType,
        byteSize: file!.buffer.length,
        width: info.width,
        height: info.height,
      },
    })
    return { imageId, width: info.width, height: info.height }
  }

  /** 读取孩子名下的图片行；越权与不存在一律 404，避免暴露存在性。 */
  async requireOwned(childId: string, imageId: string): Promise<{ id: string; childId: string; storageKey: string }> {
    const image = await this.prisma.gradingImage.findFirst({
      where: { id: imageId, childId },
      select: { id: true, childId: true, storageKey: true },
    })
    if (!image) throw new ProblemError(404, 'GRADING_IMAGE_NOT_FOUND', '图片不存在')
    return image
  }
}
