/**
 * 调框后的单题重检。
 *
 * 关键取舍：重检失败时**恢复原判定**并让报告回到完成态，而不是把整份报告标失败。
 * 家长只是挪了个框，不该因此丢掉已经看过的结论；失败只影响这一题。
 */
import { Inject, Injectable } from '@nestjs/common'
import { logger } from '@server/log'
import { ProblemError } from '@server/http'
import type { PipelineOptions } from '../pipeline/config'
import { PIPELINE_OPTIONS, STAGE_DEPS } from '../pipeline/pipeline.tokens'
import type { PublishInput } from '../pipeline/pipeline.service'
import type { StageDeps } from '../pipeline/pipeline-stages'
import { PrismaService } from '../prisma/prisma.module'
import { STORAGE, type StoragePort } from '../storage/storage.port'
import { regradeFrame } from './frame-regrade'

export type RecheckOutcome = 'COMPLETED' | 'SUPERSEDED'

@Injectable()
export class RecheckService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(STORAGE) private readonly storage: StoragePort,
    @Inject(STAGE_DEPS) private readonly stages: StageDeps,
    @Inject(PIPELINE_OPTIONS) private readonly options: PipelineOptions,
  ) {}

  async run(
    input: { reportId: string; childId: string; owner: string; attemptNo: number },
    hooks: { publish: (input: PublishInput) => Promise<void> },
  ): Promise<RecheckOutcome> {
    const report = await this.prisma.gradingReport.findFirst({
      where: { id: input.reportId, childId: input.childId },
      include: { image: true },
    })
    if (!report || !report.recheckFrameId) return 'SUPERSEDED'
    const frame = await this.prisma.questionFrame.findUnique({ where: { id: report.recheckFrameId } })
    if (!frame) throw new ProblemError(404, 'GRADING_FRAME_NOT_FOUND', '这道题不存在')

    const pageKey = report.processedStorageKey ?? report.image.storageKey
    const page = await this.storage.read(pageKey)

    let graded
    try {
      graded = await regradeFrame(this.stages, {
        subject: report.subject,
        contentRegions: frame.contentRegions,
        page: { image: page.content, contentType: page.contentType },
        box: { x: frame.bboxX, y: frame.bboxY, width: frame.bboxWidth, height: frame.bboxHeight },
      })
    } catch (error) {
      // 重检失败：把上一版判定放回去，报告仍然可用。
      await this.restorePrevious(input.reportId, frame.id, input.owner, input.attemptNo, error)
      return 'COMPLETED'
    }

    const applied = await this.prisma.$transaction(async (tx) => {
      const current = await tx.gradingReport.findUnique({
        where: { id: input.reportId },
        select: { claimOwner: true, status: true },
      })
      if (!current || current.claimOwner !== input.owner || current.status !== 'PROCESSING') return false

      await tx.questionFrame.update({
        where: { id: frame.id },
        data: {
          question: graded.question,
          studentAnswer: graded.studentAnswer,
          result: graded.result,
          explanation: graded.explanation,
          explanationItems: graded.explanationItems ?? undefined,
          itemRelation: graded.itemRelation ?? undefined,
          errorReason: graded.errorReason,
          knowledgePointName: graded.knowledgePointName,
          confidence: graded.confidence,
        },
      })
      await tx.gradingReport.update({
        where: { id: input.reportId },
        data: { status: 'COMPLETED', recheckFrameId: null, claimOwner: null, claimedAt: null },
      })
      await tx.gradingAttempt.updateMany({
        where: { reportId: input.reportId, attemptNo: input.attemptNo, status: 'RUNNING' },
        data: { status: 'SUCCEEDED', stage: 'GRADE', finishedAt: new Date() },
      })
      return true
    })
    if (!applied) return 'SUPERSEDED'

    await this.publishReport(input.reportId, hooks)
    return 'COMPLETED'
  }

  /** 失败回滚：读取调整前快照，恢复判定并把报告放回完成态。 */
  private async restorePrevious(
    reportId: string,
    frameId: string,
    owner: string,
    attemptNo: number,
    error: unknown,
  ): Promise<void> {
    const snapshot = await this.prisma.questionFrameRevision.findFirst({
      where: { frameId },
      orderBy: { revision: 'desc' },
    })
    const detail = error instanceof Error ? error.message.slice(0, 300) : String(error).slice(0, 300)
    await this.prisma.$transaction(async (tx) => {
      const current = await tx.gradingReport.findUnique({
        where: { id: reportId },
        select: { claimOwner: true },
      })
      if (current?.claimOwner && current.claimOwner !== owner) return
      await tx.questionFrame.update({
        where: { id: frameId },
        data: {
          result: snapshot?.result ?? 'UNDETERMINED',
          explanation: snapshot
            ? `${snapshot.explanation}\n（按新题框重检失败，已保留原判定）`
            : '按新题框重检失败，请重试或重新拍照。',
        },
      })
      await tx.gradingReport.update({
        where: { id: reportId },
        data: { status: 'COMPLETED', recheckFrameId: null, claimOwner: null, claimedAt: null },
      })
      await tx.gradingAttempt.updateMany({
        where: { reportId, attemptNo, status: 'RUNNING' },
        data: { status: 'FAILED', stage: 'GRADE', errorCode: 'RECHECK_FAILED', errorDetail: detail, finishedAt: new Date() },
      })
    })
  }

  private async publishReport(reportId: string, hooks: { publish: (input: PublishInput) => Promise<void> }): Promise<void> {
    const report = await this.prisma.gradingReport.findUnique({
      where: { id: reportId },
      include: { frames: { orderBy: { frameIndex: 'asc' } } },
    })
    if (!report) return
    try {
      await hooks.publish({
        reportId: report.id,
        childId: report.childId,
        subject: report.subject,
        taskId: report.taskId,
        frames: report.frames.map((frame) => ({
          box: { x: frame.bboxX, y: frame.bboxY, width: frame.bboxWidth, height: frame.bboxHeight },
          graded: {
            result: {
              frameId: frame.id,
              question: frame.question,
              studentAnswer: frame.studentAnswer,
              result: frame.result as 'CORRECT' | 'WRONG' | 'UNDETERMINED',
              explanation: frame.explanation,
              errorReason: frame.errorReason,
              knowledgePointName: frame.knowledgePointName,
              confidence: frame.confidence ?? 0,
            },
            rechecked: false,
            recalculated: false,
          },
        })),
      })
    } catch (error) {
      logger.error('[grading] 重检后的事件发布失败', reportId, error)
    }
  }

  /** 供测试与排障读取当前生效参数。 */
  get optionsSnapshot(): PipelineOptions {
    return this.options
  }
}
