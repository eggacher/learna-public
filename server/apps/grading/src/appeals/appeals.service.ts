/**
 * 申诉创建：说明选填，可附补充图；没有新信息就不再复核（已拍板）。
 *
 * 「有没有新信息」用输入摘要判断，而不是靠前端灰按钮：
 * 同一题的说明与补图都没变，再点一次不该产生第二次模型调用与第二条申诉。
 */
import { createHash } from 'node:crypto'
import { Inject, Injectable } from '@nestjs/common'
import { EVENT_BUS, EventBus } from '@server/bus'
import { ProblemError, newId } from '@server/http'
import { ImagesService } from '../grading/images.service'
import { PrismaService } from '../prisma/prisma.module'
import { appealSubmittedEvent } from './appeal-events'

const MAX_NOTE_LENGTH = 500
/** 只有「错」与「待确认」可以申诉；判对了不该申诉，否则等于让模型反复自证。 */
const APPEALABLE_RESULTS = new Set(['WRONG', 'UNDETERMINED'])

@Injectable()
export class AppealsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly images: ImagesService,
    @Inject(EVENT_BUS) private readonly bus: EventBus,
  ) {}

  async create(
    childId: string,
    reportId: string,
    frameId: string,
    body: Record<string, unknown>,
    traceId: string,
  ): Promise<{ appealId: string; status: string }> {
    const note = normalizeNote(body.note)
    const supplementaryImageId =
      body.supplementaryImageId === undefined || body.supplementaryImageId === null
        ? null
        : String(body.supplementaryImageId)
    const expectedRevision = Number(body.expectedRevision)
    if (!Number.isInteger(expectedRevision) || expectedRevision < 1) {
      throw new ProblemError(400, 'GRADING_REVISION_REQUIRED', '需要提供 expectedRevision')
    }

    const frame = await this.prisma.questionFrame.findFirst({
      where: { id: frameId, reportId, childId },
      include: { report: true },
    })
    if (!frame) throw new ProblemError(404, 'GRADING_FRAME_NOT_FOUND', '这道题不存在')
    if (frame.report.status !== 'COMPLETED') {
      throw new ProblemError(409, 'GRADING_REPORT_NOT_COMPLETED', '报告还在处理中，稍后再申诉')
    }
    if (frame.revision !== expectedRevision) {
      throw new ProblemError(409, 'GRADING_REVISION_CONFLICT', '这道题已被修改，请刷新后重试')
    }
    if (frame.appealStatus === 'APPEALING') {
      throw new ProblemError(409, 'GRADING_APPEAL_IN_PROGRESS', '这道题正在复核中')
    }
    if (!APPEALABLE_RESULTS.has(frame.result)) {
      throw new ProblemError(409, 'GRADING_FRAME_NOT_APPEALABLE', '这题判定为正确，无需申诉')
    }
    // 补图必须是这个孩子自己的图，避免用小号图片绕开归属。
    if (supplementaryImageId) await this.images.requireOwned(childId, supplementaryImageId)

    const inputHash = hashInput(note, supplementaryImageId)
    const duplicate = await this.prisma.gradingAppeal.findFirst({ where: { frameId, inputHash } })
    if (duplicate) {
      throw new ProblemError(409, 'GRADING_APPEAL_NO_NEW_INFO', '没有新的信息，先补充说明或照片再试')
    }

    const appealId = newId()
    await this.prisma.$transaction(async (tx) => {
      await tx.gradingAppeal.create({
        data: {
          id: appealId,
          childId,
          frameId,
          reportId,
          note,
          supplementaryImageId,
          status: 'APPEALING',
          previousResult: frame.result,
          revision: frame.revision,
          inputHash,
        },
      })
      // 申诉中停用这一题的其他操作（调框互斥），状态由复核结束时改写。
      await tx.questionFrame.update({ where: { id: frameId }, data: { appealStatus: 'APPEALING' } })
    })

    await this.bus.publish(
      appealSubmittedEvent({
        childId,
        reportId,
        frameId,
        appealId,
        revision: frame.revision,
        traceId,
      }),
    )
    return { appealId, status: 'APPEALING' }
  }
}

function normalizeNote(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null
  const text = String(raw).trim()
  if (text.length === 0) return null
  if (text.length > MAX_NOTE_LENGTH) {
    throw new ProblemError(400, 'GRADING_APPEAL_NOTE_TOO_LONG', `说明最多 ${MAX_NOTE_LENGTH} 字`)
  }
  return text
}

/** 输入摘要：说明 + 补图决定「是否有新信息」，与判定结果无关。 */
export function hashInput(note: string | null, supplementaryImageId: string | null): string {
  return createHash('sha256').update(JSON.stringify({ note, supplementaryImageId })).digest('hex')
}
