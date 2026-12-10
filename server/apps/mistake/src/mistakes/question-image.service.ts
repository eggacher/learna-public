/** 供模型使用的题图：批改来源必须重新确认裁图成功，不将整页回退图送模型。 */
import { Inject, Injectable } from '@nestjs/common'
import { newId, ProblemError } from '@server/http'
import { PrismaService } from '../prisma/prisma.module'
import { STORAGE, type StoragePort } from '../storage/storage.port'
import { GradingSourceClient } from './grading-source.client'

@Injectable()
export class QuestionImageService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly grading: GradingSourceClient,
    @Inject(STORAGE) private readonly storage: StoragePort,
  ) {}

  async readForModel(childId: string, mistakeId: string, imageStorageKey: string): Promise<{ content: Buffer; contentType: string }> {
    if (imageStorageKey.startsWith(`photos/${childId}/`)) {
      try {
        return await this.storage.read(imageStorageKey)
      } catch {
        throw new ProblemError(404, 'MISTAKE_IMAGE_NOT_FOUND', '题图暂不可用')
      }
    }
    if (imageStorageKey.startsWith(`entries/${childId}/`)) {
      // 历史留档可能是裁图失败时的整页回退图；只有原来源严格裁成功才可给模型。
      const job = await this.prisma.mistakeImageCopyJob.findFirst({ where: { mistakeId, childId } })
      if (job) {
        const image = await this.grading.fetchFrameImage(childId, job.reportId, job.frameId, newId(), { requireCrop: true })
        if (image) {
          return image
        }
      }
    }
    throw new ProblemError(404, 'MISTAKE_IMAGE_NOT_FOUND', '题图暂不可用')
  }
}
