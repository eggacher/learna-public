/**
 * 服务端更正入口（后台/对账用，不对 App 开放）：只认内部令牌。
 * 判定更正与「题目本身有误」都必须能回滚到判定前，AC-028 要求可追溯。
 */
import { Controller, Get, HttpCode, Param, Post, Query, Req } from '@nestjs/common'
import type { Request } from 'express'
import { ProblemError } from '@server/http'
import { requireInternal } from './gateway-guard'
import { AttemptsSnapshotService } from './attempts-snapshot.service'
import { ScheduleProgressService } from './schedule-progress.service'

@Controller('internal/review-attempts')
export class ReviewAttemptsInternalController {
  constructor(
    private readonly progress: ScheduleProgressService,
    private readonly snapshot: AttemptsSnapshotService,
  ) {}

  /**
   * 有已判定作答的孩子清单：学情全量回补要知道「有哪些孩子」，
   * 只靠本地档案会漏掉服务上线前就存在的孩子。
   */
  @HttpCode(200)
  @Get('children')
  listChildren(@Query('since') since: string | undefined, @Req() req: Request) {
    requireInternal(req)
    return this.snapshot.listChildren(since).then((childIds) => ({ childIds }))
  }

  /**
   * 学情对账清单（S7 历史回补）：按孩子列出已判定作答的真相，分页。
   * 只读、不带题目内容；学情侧拿它补齐丢失事件造成的缺样本。
   */
  @HttpCode(200)
  @Get('')
  list(
    @Query('childId') childId: string | undefined,
    @Query('since') since: string | undefined,
    @Query('cursor') cursor: string | undefined,
    @Query('limit') limit: string | undefined,
    @Req() req: Request,
  ) {
    requireInternal(req)
    if (!childId) {
      throw new ProblemError(400, 'REVIEW_CHILD_REQUIRED', 'childId 必填')
    }
    return this.snapshot.list(childId, since, cursor, limit)
  }

  /** 判定被更正：按新结论重算进度，被它取代的后续作答一并作废。 */
  @HttpCode(200)
  @Post(':attemptId/correction')
  correct(@Param('attemptId') attemptId: string, @Req() req: Request) {
    requireInternal(req)
    const result = parseResult(req.body)
    return this.progress.correct(attemptId, result)
  }

  /** 作废：题目本身无效，或人工判定该次作答不可信；推进过进度的回滚。 */
  @HttpCode(200)
  @Post(':attemptId/invalidate')
  invalidate(@Param('attemptId') attemptId: string, @Req() req: Request) {
    requireInternal(req)
    const reason = parseReason(req.body)
    return this.progress.invalidate(attemptId, reason)
  }
}

function parseResult(body: unknown): 'CORRECT' | 'WRONG' {
  const value = body && typeof body === 'object' ? (body as Record<string, unknown>).result : undefined
  // 更正只接受明确对错：把「判不了」当更正结论没有意义，也会让回滚语义含糊。
  if (value !== 'CORRECT' && value !== 'WRONG') {
    throw new ProblemError(400, 'REVIEW_CORRECTION_INVALID', 'result 只能是 CORRECT 或 WRONG')
  }
  return value
}

function parseReason(body: unknown): string {
  const value = body && typeof body === 'object' ? (body as Record<string, unknown>).reason : undefined
  if (value !== 'GENERATION_INVALID' && value !== 'CORRECTED') {
    throw new ProblemError(400, 'REVIEW_CORRECTION_INVALID', 'reason 只能是 GENERATION_INVALID 或 CORRECTED')
  }
  return value
}
