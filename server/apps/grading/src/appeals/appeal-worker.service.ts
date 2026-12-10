/**
 * 申诉复核进程：领取「复核中」的申诉，重判这一题，落三分支之一。
 *
 * 三分支（已拍板）：仍错、改判正确、待确认。
 * 只有「改判正确」额外发 grading-overturned，因为下游要据此把已入库的错题移出。
 * 复核也推进题框 revision 并留快照，历史上「原来判错、复核后判对」可查。
 */
import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common'
import { logger } from '@server/log'
import { hostname } from 'node:os'
import { EVENT_BUS, EventBus } from '@server/bus'
import { newId } from '@server/http'
import type { AppealClaim } from './appeal-claim'
import { applyAppealReview, publishAppealEvents } from './appeal-apply'
import { appealBranchOf, regradeFrame, type AppealBranch } from '../frames/frame-regrade'
import type { PipelineOptions } from '../pipeline/config'
import { PIPELINE_OPTIONS, STAGE_DEPS } from '../pipeline/pipeline.tokens'
import type { StageDeps } from '../pipeline/pipeline-stages'
import { PrismaService } from '../prisma/prisma.module'
import { STORAGE, type StoragePort } from '../storage/storage.port'


@Injectable()
export class AppealWorker implements OnModuleInit, OnModuleDestroy {
  private readonly owner = `${hostname()}:${process.pid}:appeal`
  private running = false
  private loop: Promise<void> | null = null
  private readonly enabled: boolean

  constructor(
    private readonly prisma: PrismaService,
    @Inject(STORAGE) private readonly storage: StoragePort,
    @Inject(STAGE_DEPS) private readonly stages: StageDeps,
    @Inject(PIPELINE_OPTIONS) private readonly options: PipelineOptions,
    @Inject(EVENT_BUS) private readonly bus: EventBus,
  ) {
    this.enabled = process.env.GRADING_WORKER_ENABLED !== 'false'
  }

  onModuleInit(): void {
    if (!this.enabled) return
    this.running = true
    this.loop = this.runLoop()
  }

  async onModuleDestroy(): Promise<void> {
    this.running = false
    await this.loop
  }

  async claimNext(now = new Date()): Promise<AppealClaim | null> {
    const staleBefore = new Date(now.getTime() - this.options.claimTtlMs)
    const candidates = await this.prisma.gradingAppeal.findMany({
      where: {
        status: 'APPEALING',
        OR: [{ claimedAt: null }, { claimedAt: { lt: staleBefore } }],
      },
      orderBy: { createdAt: 'asc' },
      take: 5,
      select: { id: true, frameId: true, reportId: true, childId: true },
    })
    for (const candidate of candidates) {
      const taken = await this.prisma.gradingAppeal.updateMany({
        where: {
          id: candidate.id,
          status: 'APPEALING',
          OR: [{ claimedAt: null }, { claimedAt: { lt: staleBefore } }],
        },
        data: { claimedAt: now, claimOwner: this.owner, attemptCount: { increment: 1 } },
      })
      if (taken.count === 0) continue
      return { appealId: candidate.id, frameId: candidate.frameId, reportId: candidate.reportId, childId: candidate.childId, owner: this.owner }
    }
    return null
  }

  /** 复核一条申诉；返回最终分支，便于测试断言。 */
  async review(claim: AppealClaim): Promise<AppealBranch | 'SUPERSEDED'> {
    const appeal = await this.prisma.gradingAppeal.findUnique({ where: { id: claim.appealId } })
    if (!appeal) return 'SUPERSEDED'
    const frame = await this.prisma.questionFrame.findUnique({ where: { id: claim.frameId } })
    const report = await this.prisma.gradingReport.findUnique({
      where: { id: claim.reportId },
      include: { image: true },
    })
    if (!frame || !report) return 'SUPERSEDED'

    const pageKey = report.processedStorageKey ?? report.image.storageKey
    let page
    try {
      page = await this.storage.read(pageKey)
    } catch {
      // 原图已经不在了（例如本地磁盘被清理）：这条申诉永远复核不了。
      // 收尾成「待确认」并说明原因，不能让它一直挂着被反复领取。
      await this.closeUnreviewable(claim, frame)
      return 'UNDETERMINED'
    }
    const extra = appeal.supplementaryImageId
      ? await this.loadSupplementary(appeal.supplementaryImageId)
      : null

    const graded = await regradeFrame(this.stages, {
      contentRegions: frame.contentRegions,
      subject: report.subject,
      page: { image: page.content, contentType: page.contentType },
      box: { x: frame.bboxX, y: frame.bboxY, width: frame.bboxWidth, height: frame.bboxHeight },
      note: appeal.note,
      extraImage: extra,
    })

    const branch = appealBranchOf(graded.result, appeal.previousResult)
    const applied = await applyAppealReview(this.prisma, { claim, appeal, frame, graded, branch })
    if (!applied) return 'SUPERSEDED'

    await publishAppealEvents(this.bus, {
      claim,
      previousResult: appeal.previousResult,
      newResult: graded.result,
      branch,
      revision: frame.revision + 1,
    })
    return branch
  }

  /** 无法复核时收尾：状态置待确认并写清原因，避免无限重试。 */
  private async closeUnreviewable(
    claim: AppealClaim,
    frame: { id: string; revision: number },
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.gradingAppeal.updateMany({
        where: { id: claim.appealId, status: 'APPEALING' },
        data: {
          status: 'UNDETERMINED',
          resolutionNote: '原图已不可用，这次没法复核。可以重新拍一页再检查。',
          resolvedAt: new Date(),
          claimOwner: null,
          claimedAt: null,
        },
      })
      await tx.questionFrame.update({
        where: { id: frame.id },
        data: {
          appealStatus: 'UNDETERMINED',
          appealNote: '原图已不可用，这次没法复核。可以重新拍一页再检查。',
        },
      })
    })
  }

  private async loadSupplementary(imageId: string): Promise<{ image: Buffer; contentType: string } | null> {
    const image = await this.prisma.gradingImage.findUnique({ where: { id: imageId } })
    if (!image) return null
    const content = await this.storage.read(image.storageKey)
    return { image: content.content, contentType: content.contentType }
  }

  /** 测试与手动补跑：把当前排队的申诉处理完。 */
  async drain(limit = 20): Promise<number> {
    let processed = 0
    while (processed < limit) {
      const claim = await this.claimNext()
      if (!claim) break
      await this.review(claim).catch((error) => logger.error('[grading] 申诉复核异常', error))
      processed += 1
    }
    return processed
  }

  private async runLoop(): Promise<void> {
    while (this.running) {
      let worked = false
      try {
        const claim = await this.claimNext()
        if (claim) {
          worked = true
          await this.review(claim)
        }
      } catch (error) {
        logger.error('[grading] 申诉循环异常', error)
      }
      if (!worked) await new Promise((resolve) => setTimeout(resolve, this.options.pollIntervalMs))
    }
  }
}
