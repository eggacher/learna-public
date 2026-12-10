/**
 * 题框调整（已拍板：只调已有框，确认后才重检，保留原判定）。
 *
 * 为什么「确认」与「拖动」分开：拖动是前端手感，确认才产生一次供应商调用。
 * 调整前先写一版快照，新判定覆盖的是当前值而不是历史值——
 * 家长看到「这题刚才判错，调框后判对了」比只看到最后结论更有用。
 */
import { Injectable } from '@nestjs/common'
import { ProblemError, newId } from '@server/http'
import type { GradingBox } from '@learna/contracts'
import { readFrameRegions } from '../pipeline/segmentation/frame-regions'
import { Prisma } from '../generated/client'
import { PrismaService } from '../prisma/prisma.module'

/** 框太小基本是误触；上限 100 由百分比坐标本身约束。 */
const MIN_BOX_EDGE = 2

export interface AdjustResult {
  frameId: string
  bbox: GradingBox
  revision: number
  result: string
  reportStatus: string
}

@Injectable()
export class FrameAdjustService {
  constructor(private readonly prisma: PrismaService) {}

  async adjust(
    childId: string,
    reportId: string,
    frameId: string,
    input: { bbox?: unknown; expectedRevision?: unknown },
  ): Promise<AdjustResult> {
    const bbox = validateBox(input.bbox)
    const expectedRevision = Number(input.expectedRevision)
    if (!Number.isInteger(expectedRevision) || expectedRevision < 1) {
      throw new ProblemError(400, 'GRADING_REVISION_REQUIRED', '需要提供 expectedRevision')
    }

    const frame = await this.prisma.questionFrame.findFirst({
      where: { id: frameId, reportId, childId },
      include: { report: true },
    })
    if (!frame) throw new ProblemError(404, 'GRADING_FRAME_NOT_FOUND', '这道题不存在')
    if (frame.revision !== expectedRevision) {
      throw new ProblemError(409, 'GRADING_REVISION_CONFLICT', '这道题已被修改，请刷新后重试')
    }
    // 申诉中与调框互斥（已拍板）：否则同一题会被两套结论同时推进。
    if (frame.appealStatus === 'APPEALING') {
      throw new ProblemError(409, 'GRADING_FRAME_APPEALING', '这题正在复核，暂不能调框')
    }
    if (frame.report.status !== 'COMPLETED') {
      throw new ProblemError(409, 'GRADING_REPORT_NOT_COMPLETED', '报告还在处理中，稍后再调框')
    }

    // 多区域调整需要逐区域交互；旧的单框请求不能覆盖掉其余正文和共同材料。
    const regions = frame.contentRegions ? readFrameRegions(frame.contentRegions, bbox) : null
    if (regions && (regions.regions.length > 1 || regions.materials.length > 0)) {
      throw new ProblemError(409, 'GRADING_MULTI_REGION_ADJUST_REQUIRED', '这题包含多个内容区域，请使用逐区域调整')
    }
    const nextRevision = frame.revision + 1
    await this.prisma.$transaction(async (tx) => {
      // 先把当前状态存成快照，重检失败时用它回滚，不让家长丢结论。
      await tx.questionFrameRevision.create({
        data: {
          id: newId(),
          frameId,
          reportId,
          childId,
          revision: frame.revision,
          bboxX: frame.bboxX,
          bboxY: frame.bboxY,
          bboxWidth: frame.bboxWidth,
          bboxHeight: frame.bboxHeight,
          result: frame.result,
          explanation: frame.explanation,
          source: 'ADJUST',
          contentRegions: frame.contentRegions ?? Prisma.DbNull,
        },
      })
      await tx.questionFrame.update({
        where: { id: frameId },
        data: {
          bboxX: bbox.x,
          bboxY: bbox.y,
          bboxWidth: bbox.width,
          bboxHeight: bbox.height,
          ...(regions ? { contentRegions: { regions: [{ ...bbox }], materials: [] } } : {}),
          revision: nextRevision,
          result: 'PENDING',
          explanation: '正在按新题框重新批改这一题…',
        },
      })
      // 只重检这一题：置 recheckFrameId，处理进程不会重跑切题与整页判题。
      await tx.gradingReport.update({
        where: { id: reportId },
        data: { status: 'PROCESSING', recheckFrameId: frameId, claimedAt: null, claimOwner: null, queuedAt: new Date() },
      })
    })

    return {
      frameId,
      bbox,
      revision: nextRevision,
      result: 'PENDING',
      reportStatus: 'PROCESSING',
    }
  }
}

/** 归一化题框：只接受百分比坐标，越界直接拒绝而不是悄悄裁剪（裁剪会误导家长）。 */
export function validateBox(raw: unknown): GradingBox {
  const record = raw as Record<string, unknown> | null
  const nums = ['x', 'y', 'width', 'height'].map((key) => Number(record?.[key]))
  if (nums.some((value) => !Number.isFinite(value))) {
    throw new ProblemError(400, 'GRADING_BOX_INVALID', '题框坐标格式不正确')
  }
  const [x, y, width, height] = nums as [number, number, number, number]
  if (x < 0 || y < 0 || width < MIN_BOX_EDGE || height < MIN_BOX_EDGE || x + width > 100.5 || y + height > 100.5) {
    throw new ProblemError(400, 'GRADING_BOX_INVALID', '题框超出页面范围或太小')
  }
  return { x, y, width, height }
}
