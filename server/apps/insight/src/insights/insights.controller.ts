/**
 * 学情 HTTP 入口：保持薄——校验凭据与参数，业务交给 Service。
 * 返回码按 D5：GET 显式 200。
 */
import { Controller, Get, HttpCode, Param, Post, Query, Req } from '@nestjs/common'
import type { Request } from 'express'
import { ProblemError } from '@server/http'
import { INSIGHT_SUBJECTS } from './subjects'
import { requireGateway, requireInternal } from './gateway-guard'
import { InsightReconcileService } from './insight-reconcile.service'
import { InferredClueService } from './inferred-clue.service'
import { InsightsQueryService } from './insights-query.service'
import { WeakPointSummaryService } from './weak-point-summary.service'

@Controller('children/:childId')
export class InsightsController {
  constructor(
    private readonly insights: InsightsQueryService,
    private readonly weakPointSummary: WeakPointSummaryService,
    private readonly inferredClues: InferredClueService,
  ) {}

  @HttpCode(200)
  @Get('insights/weak-point-summary')
  summary(@Param('childId') childId: string, @Req() req: Request) {
    requireGateway(req)
    return this.weakPointSummary.summarize(childId)
  }

  /**
   * AI 推断的错因线索：按「大类 + 知识点」两层，带样本数与日期跨度。
   * 这不是批改结论，前端必须标注「尚未验证」，也不进周报。
   */
  @HttpCode(200)
  @Get('insights/inferred-error-clues')
  inferredErrorClues(@Param('childId') childId: string, @Req() req: Request) {
    requireGateway(req)
    return this.inferredClues.summarize(childId)
  }

  /** subject 可空：不传就是全部学科；传了不认识的值直接 400，不猜学科。 */
  @HttpCode(200)
  @Get('insights/knowledge-points')
  knowledgePoints(
    @Param('childId') childId: string,
    @Query('subject') subject: string | undefined,
    @Req() req: Request,
  ) {
    requireGateway(req)
    return this.insights.listKnowledgePoints(childId, parseSubject(subject))
  }
}

function parseSubject(raw: string | undefined): string | undefined {
  if (!raw) return undefined
  if (!(INSIGHT_SUBJECTS as readonly string[]).includes(raw)) {
    throw new ProblemError(400, 'INSIGHT_SUBJECT_INVALID', '学科参数无效')
  }
  return raw
}

/**
 * 内部端点：历史回补对账（拍板：上游为准、只收敛不推测）。
 * childId 可选——排障时只想核对一个孩子；since 可选——只回补某段时间。
 */
@Controller('internal/insights')
export class InsightInternalController {
  constructor(private readonly reconcile: InsightReconcileService) {}

  @HttpCode(200)
  @Post('reconcile')
  reconcileNow(
    @Query('childId') childId: string | undefined,
    @Query('since') since: string | undefined,
    @Req() req: Request,
  ) {
    requireInternal(req)
    return this.reconcile.run(childId ? [childId] : undefined, since)
  }
}

/**
 * 内部端点：小书童的学情投影查询（S8 拍板 #8）。
 * 只给有证据的薄弱点与「还需更多作答」的计数；不带任何未入库批改结果。
 */
@Controller('internal/children')
export class InsightProjectionInternalController {
  constructor(private readonly insights: InsightsQueryService) {}

  @HttpCode(200)
  @Get(':childId/insights/projection')
  projection(@Param('childId') childId: string, @Req() req: Request) {
    requireInternal(req)
    return this.insights.tutorProjection(childId)
  }
}

@Controller()
export class InsightHealthController {
  @Get('healthz')
  health() {
    return { ok: true }
  }
}
