/**
 * 申诉复核的落库与发事件：把「写库」和「发消息」从处理循环里拆出来，
 * 让处理进程只管领取与调度，两边都能单独读。
 */
import { EventBus } from '@server/bus'
import { newId } from '@server/http'
import type { PrismaService } from '../prisma/prisma.module'
import type { AppealBranch } from '../frames/frame-regrade'
import type { ExplanationItem } from '../pipeline/ports'
import { appealResolvedEvent, gradingOverturnedEvent } from './appeal-events'
import type { AppealClaim } from './appeal-claim'

export async function applyAppealReview(
  prisma: PrismaService,
  input: {
    claim: AppealClaim
    appeal: { id: string; revision: number; previousResult: string }
    frame: {
      id: string
      reportId: string
      childId: string
      revision: number
      bboxX: number
      bboxY: number
      bboxWidth: number
      bboxHeight: number
      result: string
      explanation: string
    }
    graded: {
      result: string
      explanation: string
      explanationItems?: ExplanationItem[]
      itemRelation?: 'INDEPENDENT' | 'SHARED'
      errorReason: string | null
      knowledgePointName: string | null
      confidence: number
    }
    branch: AppealBranch
  },
): Promise<boolean> {
  const { claim, appeal, frame, graded, branch } = input
  return prisma.$transaction(async (tx) => {
      const current = await tx.gradingAppeal.findUnique({
        where: { id: appeal.id },
        select: { claimOwner: true, status: true },
      })
      if (!current || current.claimOwner !== claim.owner || current.status !== 'APPEALING') return false

      await tx.questionFrameRevision.create({
        data: {
          id: newId(),
          frameId: frame.id,
          reportId: frame.reportId,
          childId: frame.childId,
          revision: frame.revision,
          bboxX: frame.bboxX,
          bboxY: frame.bboxY,
          bboxWidth: frame.bboxWidth,
          bboxHeight: frame.bboxHeight,
          result: frame.result,
          explanation: frame.explanation,
          source: 'APPEAL',
        },
      })
      await tx.questionFrame.update({
        where: { id: frame.id },
        data: {
          result: branch === 'OVERTURNED' ? 'CORRECT' : branch === 'UPHELD' ? 'WRONG' : 'UNDETERMINED',
          explanation: graded.explanation,
          explanationItems: graded.explanationItems ?? undefined,
          itemRelation: graded.itemRelation ?? undefined,
          errorReason: graded.errorReason,
          knowledgePointName: graded.knowledgePointName,
          confidence: graded.confidence,
          appealStatus: branch,
          // 待确认时把「缺什么」写给家长看。
          appealNote: branch === 'UNDETERMINED' ? graded.explanation : null,
          revision: frame.revision + 1,
        },
      })
      await tx.gradingAppeal.update({
        where: { id: appeal.id },
        data: {
          status: branch,
          newResult: graded.result,
          resolutionNote: graded.explanation,
          resolvedAt: new Date(),
          claimOwner: null,
          claimedAt: null,
        },
      })
      return true
    })
  }

export async function publishAppealEvents(
  bus: EventBus,
  input: {
    claim: AppealClaim
    previousResult: string
    newResult: string
    branch: AppealBranch
    revision: number
  },
): Promise<void> {
  const { claim, previousResult, newResult, branch, revision } = input
  const traceId = newId()
  const base = {
    childId: claim.childId,
    reportId: claim.reportId,
    frameId: claim.frameId,
    appealId: claim.appealId,
    revision,
    traceId,
  }
  await bus.publish(appealResolvedEvent({ ...base, previousResult, newResult }))
  if (branch === 'OVERTURNED') await bus.publish(gradingOverturnedEvent(base))
}
