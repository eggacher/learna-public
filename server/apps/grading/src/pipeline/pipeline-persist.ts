/**
 * 结果落库：全部在一个事务里完成，且先确认「这次领取仍然有效」。
 *
 * 为什么要校验领取权：供应商慢返回时，报告可能已经被判超时、被另一个进程
 * 重新领取并写完。晚到的旧结果如果直接覆盖，就会把新结论换成旧结论。
 * 这类「晚返回」按 SUPERSEDED 记账，不写报告。
 */
import type { Prisma } from '../generated/client'
import { newId } from '@server/http'
import type { PrismaService } from '../prisma/prisma.module'
import type { GradedFrame } from './pipeline-stages'
import type { DetectedBox, GpuReviewCandidates } from './ports'

export class SupersededError extends Error {
  constructor() {
    super('CLAIM_SUPERSEDED')
  }
}

export interface FrameDraft {
  contentRegions?: { regions: DetectedBox[]; materials: DetectedBox[] }
  box: DetectedBox
  graded: GradedFrame
}

export interface PersistInput {
  reportId: string
  childId: string
  owner: string
  attemptNo: number
  processedStorageKey: string
  preprocessingCode: string
  /** 模型识别出的学科，落库后报告才「有学科」。 */
  subject: string | null
  possibleMissingQuestions?: boolean
  /** GPU 自动切题快照；与报告完成在同一事务中留证。 */
  gpuSnapshot?: {
    imageId: string
    width: number
    height: number
    review: GpuReviewCandidates
    enhancementWarnings: string[]
    cutWarnings: string[]
  }
  frames: FrameDraft[]
  now?: Date
}

/** 事务写报告与题框；返回写入的题框数量。领取权失效抛 SupersededError。 */
export async function persistCompleted(prisma: PrismaService, input: PersistInput): Promise<number> {
  return prisma.$transaction(async (tx) => {
    const current = await tx.gradingReport.findUnique({
      where: { id: input.reportId },
      select: { claimOwner: true, status: true },
    })
    if (!current || current.claimOwner !== input.owner || current.status !== 'PROCESSING') {
      throw new SupersededError()
    }

    if (input.gpuSnapshot) {
      const snapshot = input.gpuSnapshot
      await tx.gradingGpuPreview.create({ data: {
        id: newId(), childId: input.childId, imageId: snapshot.imageId,
        processedStorageKey: input.processedStorageKey, width: snapshot.width, height: snapshot.height,
        candidates: JSON.parse(JSON.stringify({
          ...snapshot.review,
          enhancementReasons: snapshot.enhancementWarnings.length ? snapshot.enhancementWarnings : ['增强完成，请对照原图核对'],
          reasons: snapshot.cutWarnings.length ? snapshot.cutWarnings : ['切题候选需要核对'],
        })) as Prisma.InputJsonValue,
      } })
    }

    // 同一次运行内的重试可能留下半成品，先清空再整页写入，保证题框与页面一致。
    await tx.questionFrame.deleteMany({ where: { reportId: input.reportId } })
    for (const [index, frame] of input.frames.entries()) {
      const { box, graded } = frame
      await tx.questionFrame.create({
        data: {
          id: graded.result.frameId,
          reportId: input.reportId,
          childId: input.childId,
          frameIndex: index,
          bboxX: box.x,
          bboxY: box.y,
          bboxWidth: box.width,
          bboxHeight: box.height,
          contentRegions: frame.contentRegions ? { regions: frame.contentRegions.regions.map((region) => ({ ...region })), materials: frame.contentRegions.materials.map((region) => ({ ...region })) } : undefined,
          question: graded.result.question,
          studentAnswer: graded.result.studentAnswer,
          result: graded.result.result,
          explanation: graded.result.explanation,
          explanationItems: graded.result.explanationItems ?? undefined,
          itemRelation: graded.result.itemRelation ?? undefined,
          errorReason: graded.result.errorReason,
          knowledgePointName: graded.result.knowledgePointName,
          confidence: graded.result.confidence,
          revision: 1,
        },
      })
    }

    await tx.gradingReport.update({
      where: { id: input.reportId },
      data: {
        status: 'COMPLETED',
        failureCode: null,
        possibleMissingQuestions: input.possibleMissingQuestions ?? false,
        processedStorageKey: input.processedStorageKey,
        preprocessingCode: input.preprocessingCode,
        subject: input.subject,
        // 完成后释放领取权，避免被后续轮询重复处理。
        claimOwner: null,
        claimedAt: null,
      },
    })
    await tx.gradingAttempt.updateMany({
      where: { reportId: input.reportId, attemptNo: input.attemptNo, status: 'RUNNING' },
      data: { status: 'SUCCEEDED', finishedAt: input.now ?? new Date() },
    })
    return input.frames.length
  })
}

export interface FailInput {
  reportId: string
  owner: string
  attemptNo: number
  failureCode: string
  stage: string
  errorCode: string
  detail: string
  now?: Date
}

/** 失败落库：只有仍持有领取权的进程才能把报告标失败。 */
export async function persistFailed(prisma: PrismaService, input: FailInput): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const current = await tx.gradingReport.findUnique({
      where: { id: input.reportId },
      select: { claimOwner: true, status: true },
    })
    if (!current || current.claimOwner !== input.owner || current.status !== 'PROCESSING') {
      await tx.gradingAttempt.updateMany({
        where: { reportId: input.reportId, attemptNo: input.attemptNo, status: 'RUNNING' },
        data: { status: 'SUPERSEDED', finishedAt: input.now ?? new Date() },
      })
      return false
    }
    await tx.gradingReport.update({
      where: { id: input.reportId },
      data: {
        status: 'FAILED',
        failureCode: input.failureCode,
        claimOwner: null,
        claimedAt: null,
      },
    })
    await tx.gradingAttempt.updateMany({
      where: { reportId: input.reportId, attemptNo: input.attemptNo, status: 'RUNNING' },
      data: {
        status: 'FAILED',
        stage: input.stage,
        errorCode: input.errorCode,
        errorDetail: input.detail,
        finishedAt: input.now ?? new Date(),
      },
    })
    return true
  })
}
