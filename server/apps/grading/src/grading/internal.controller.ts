/**
 * 批改服务的内部只读接口（供错题服务 S5 调用）：读取单题最新快照与题图。
 *
 * 为什么单独开：S4 的事件 payload 不含 mistakeId 也不含图片地址，
 * 错题服务必须能按 (reportId, frameId) 回查「现在这一题是什么状态」，
 * 否则改判事件无法定位来源、收录也无法二次核对版本。
 *
 * 只读、只走内部令牌、不返回任何其他孩子数据。
 */
import { Controller, Get, HttpCode, Param, Query, Req, Res, Inject } from '@nestjs/common'
import type { Request, Response } from 'express'
import { ProblemError } from '@server/http'
import { PrismaService } from '../prisma/prisma.module'
import { STORAGE, type StoragePort } from '../storage/storage.port'
import { readFrameRegions } from '../pipeline/segmentation/frame-regions'
import { cropQuestionRegions } from '../pipeline/segmentation/crop-regions'
import { cropFrame } from '../pipeline/image-crop'
import { canCollect, readExplanationItems } from './report-read.service'

function requireInternal(req: Request): void {
  if (req.headers['x-internal-token'] !== (process.env.INTERNAL_TOKEN ?? 'dev-internal-change-me')) {
    throw new ProblemError(401, 'GRADING_INTERNAL_UNAUTHORIZED', '内部令牌无效')
  }
}

/** 依附关系：枚举外或空一律 null，错题服务缺省按 SHARED（整框收录）。 */
function readItemRelation(value: string | null): 'INDEPENDENT' | 'SHARED' | null {
  return value === 'INDEPENDENT' || value === 'SHARED' ? value : null
}

@Controller('internal/children')
export class GradingInternalController {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(STORAGE) private readonly storage: StoragePort,
  ) {}

  @Get(':childId/grading-frames/:reportId/:frameId')
  @HttpCode(200)
  async frameSnapshot(
    @Param('childId') childId: string,
    @Param('reportId') reportId: string,
    @Param('frameId') frameId: string,
    @Req() req: Request,
  ) {
    requireInternal(req)
    const frame = await this.requireFrame(childId, reportId, frameId)
    return {
      reportId,
      frameId,
      childId,
      subject: frame.report.subject,
      result: frame.result,
      appealStatus: frame.appealStatus,
      revision: frame.revision,
      question: frame.question,
      studentAnswer: frame.studentAnswer,
      explanation: frame.explanation,
      errorReason: frame.errorReason,
      knowledgePointName: frame.knowledgePointName,
      explanationItems: readExplanationItems(frame.explanationItems) ?? null,
      itemRelation: readItemRelation(frame.itemRelation),
      // 资格由批改服务计算，错题服务据此判定，不接受客户端自报
      canCollect: canCollect(frame.result, frame.appealStatus),
      // 题框单位沿用库内存储（0–100 百分比），调用方若需裁图请直接用 /image
      bbox: {
        x: frame.bboxX,
        y: frame.bboxY,
        width: frame.bboxWidth,
        height: frame.bboxHeight,
      },
    }
  }

  /** 返回该题的裁图（裁不出时退回整页处理图），供错题服务留档。 */
  @Get(':childId/grading-frames/:reportId/:frameId/image')
  async frameImage(
    @Param('childId') childId: string,
    @Param('reportId') reportId: string,
    @Param('frameId') frameId: string,
    @Query('requireCrop') requireCrop: string | undefined,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    requireInternal(req)
    const frame = await this.requireFrame(childId, reportId, frameId)
    const key = frame.report.processedStorageKey ?? frame.report.image.storageKey
    const page = await this.storage.read(key)
    const box = {
      x: frame.bboxX,
      y: frame.bboxY,
      width: frame.bboxWidth,
      height: frame.bboxHeight,
    }
    const cropped = frame.contentRegions
      ? await cropQuestionRegions(page.content, readFrameRegions(frame.contentRegions, box))
      : await cropFrame(page.content, box)
    // 带图出题不能把裁图失败悄悄退回整页，避免邻题及无关内容进入模型。
    if (!cropped && requireCrop === '1') {
      throw new ProblemError(422, 'GRADING_CROP_UNAVAILABLE', '题图暂时无法裁出')
    }
    const body = cropped ?? { image: page.content, contentType: page.contentType }
    res.status(200).type(body.contentType).send(body.image)
  }

  private async requireFrame(childId: string, reportId: string, frameId: string) {
    const frame = await this.prisma.questionFrame.findFirst({
      where: { id: frameId, reportId, childId },
      include: { report: { include: { image: true } } },
    })
    // 越权与不存在一律 404，不暴露存在性（与 S4 其他接口同口径）。
    if (!frame) throw new ProblemError(404, 'GRADING_FRAME_NOT_FOUND', '这道题不存在')
    return frame
  }
}
