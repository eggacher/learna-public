/**
 * 分类运维接口（仅内部令牌）：骨架扩充或换模型后，把认不出的题放回待分类队列。
 */
import { Body, Controller, Headers, HttpCode, HttpStatus, Param, Post, Req } from '@nestjs/common'
import type { Request } from 'express'
import { ClassificationAdminService } from './classification-admin.service'
import { requireInternal } from './gateway-guard'
import { optionalChildIdOf, recordOf } from './internal-body'
import { ProblemError } from '@server/http'

function validateCorrectionBody(body: unknown): { childId: string; expectedKnowledgePointId: string; reason: string } {
  if (!body || typeof body !== 'object') {
    throw new ProblemError(400, 'MISTAKE_INVALID_BODY', '需要提供孩子、原知识点和纠正原因')
  }
  const fields = body as Record<string, unknown>
  const { childId, expectedKnowledgePointId, reason } = fields
  if (typeof childId !== 'string' || !childId.trim() || typeof expectedKnowledgePointId !== 'string'
    || !expectedKnowledgePointId.trim() || typeof reason !== 'string' || !reason.trim() || reason.length > 500) {
    throw new ProblemError(400, 'MISTAKE_INVALID_BODY', '孩子、原知识点和纠正原因均不能为空')
  }
  return { childId: childId.trim(), expectedKnowledgePointId: expectedKnowledgePointId.trim(), reason: reason.trim() }
}

@Controller('internal/mistakes')
export class ClassificationInternalController {
  constructor(private readonly admin: ClassificationAdminService) {}

  @Post(':mistakeId/classification-corrections')
  @HttpCode(HttpStatus.OK)
  async clearClassification(@Param('mistakeId') mistakeId: string, @Req() req: Request, @Body() body: unknown) {
    requireInternal(req)
    return this.admin.clearClassification({ ...validateCorrectionBody(body), mistakeId })
  }

  /** 重跑分类：不传 childId 时处理全库，命名沿用「认不出」这一结果的语义。 */
  @Post('reclassify')
  @HttpCode(HttpStatus.OK)
  async reclassify(
    @Req() req: Request,
    @Headers('x-internal-token') _token: string | undefined,
    @Body() body: unknown,
  ) {
    requireInternal(req)
    const { childId } = optionalChildIdOf(recordOf(body, '请求体必须是对象'))
    return this.admin.requeue(childId)
  }
}
