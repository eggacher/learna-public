/** 批改题图留存：首次失败后退避重试，题目收录结果不受影响。 */
import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common'
import { logger } from '@server/log'
import { newId } from '@server/http'
import { PrismaService } from '../prisma/prisma.module'
import { entryImageKey } from '../storage/storage.keys'
import { STORAGE, type StoragePort } from '../storage/storage.port'
import { GradingSourceClient } from './grading-source.client'
import { registerErrorInferenceIfEligible } from './inference-registration'

@Injectable()
export class ImageCopyWorker implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | null = null
  private running = false

  constructor(
    private readonly prisma: PrismaService,
    private readonly grading: GradingSourceClient,
    @Inject(STORAGE) private readonly storage: StoragePort,
  ) {}

  onModuleInit(): void {
    if (process.env.MISTAKE_WORKER_DISABLED === '1') return
    this.timer = setInterval(() => {
      void this.pollOnce().catch((error: unknown) => logger.warn('[mistake] image copy poll failed', error))
    }, 5000)
    this.timer.unref?.()
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer)
  }

  async pollOnce(): Promise<void> {
    if (this.running) return
    this.running = true
    try {
      const now = new Date()
      const stale = new Date(now.getTime() - 120_000)
      const jobs = await this.prisma.mistakeImageCopyJob.findMany({
        where: { status: 'PENDING', AND: [
          { OR: [{ nextAt: null }, { nextAt: { lte: now } }] },
          { OR: [{ claimedAt: null }, { claimedAt: { lt: stale } }] },
        ] }, select: { mistakeId: true }, orderBy: { createdAt: 'asc' }, take: 3,
      })
      for (const job of jobs) await this.process(job.mistakeId)
    } finally {
      this.running = false
    }
  }

  async process(mistakeId: string): Promise<void> {
    const now = new Date()
    const owner = newId()
    const claimed = await this.prisma.mistakeImageCopyJob.updateMany({ where: {
      mistakeId, status: 'PENDING', OR: [{ claimedAt: null }, { claimedAt: { lt: new Date(now.getTime() - 120_000) } }],
    }, data: { claimedAt: now, claimOwner: owner, attempts: { increment: 1 } } })
    if (!claimed.count) return
    const job = await this.prisma.mistakeImageCopyJob.findUnique({ where: { mistakeId } })
    if (!job) return
    try {
      const entry = await this.prisma.mistakeEntry.findFirst({ where: { id: mistakeId, childId: job.childId }, select: { imageStorageKey: true } })
      if (!entry) throw new Error('MISTAKE_NOT_FOUND')
      if (!entry.imageStorageKey) {
        const image = await this.grading.fetchFrameImage(job.childId, job.reportId, job.frameId, newId())
        if (!image) throw new Error('MISTAKE_IMAGE_SOURCE_UNAVAILABLE')
        const key = entryImageKey(job.childId, mistakeId, image.contentType)
        try {
          await this.storage.put(key, image.content, image.contentType)
        } catch (error) {
          // 同一任务可能写完文件却在更新数据库前崩溃；只接受字节一致的已有文件。
          const existing = await this.storage.read(key).catch(() => null)
          if (!existing || !existing.content.equals(image.content)) throw error
        }
        await this.prisma.mistakeEntry.updateMany({ where: { id: mistakeId, childId: job.childId, imageStorageKey: null }, data: { imageStorageKey: key } })
        // 图到位才够格推断：批改来源的题收录时还没有原图，登记口径跟着图一起补。
        await registerErrorInferenceIfEligible(this.prisma, job.childId, mistakeId)
      }
      await this.prisma.mistakeImageCopyJob.updateMany({ where: { mistakeId, claimOwner: owner, status: 'PENDING' },
        data: { status: 'READY', claimedAt: null, claimOwner: null, nextAt: null, errorCode: null } })
    } catch {
      const delay = Math.min(3_600_000, 60_000 * 2 ** Math.min(job.attempts - 1, 6))
      await this.prisma.mistakeImageCopyJob.updateMany({ where: { mistakeId, claimOwner: owner, status: 'PENDING' },
        data: { claimedAt: null, claimOwner: null, nextAt: new Date(Date.now() + delay), errorCode: 'MISTAKE_IMAGE_COPY_UNAVAILABLE' } })
    }
  }
}
