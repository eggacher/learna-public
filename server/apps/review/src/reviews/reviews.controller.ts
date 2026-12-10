/**
 * 复习 HTTP 入口：保持薄——校验凭据与参数，业务交给 Service。
 * 返回码按 D5：GET 显式 200，POST 建资源 201。
 */
import { Controller, Get, HttpCode, Param, Post, Query, Req } from '@nestjs/common'
import type { Request } from 'express'
import { requireGateway, requireInternal } from './gateway-guard'
import { PlanService } from './plan.service'
import { ReconcileService } from './reconcile.service'
import { TodayReviewService } from './today.service'

/** 只接受 YYYY-MM-DD；非法值回落到今天，避免拼出脏的日期过滤条件。 */
function parseDateOrNow(raw: string | undefined): Date {
  if (raw && /^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    return new Date(`${raw}T12:00:00+08:00`)
  }
  return new Date()
}

@Controller('children/:childId')
export class ReviewsController {
  constructor(private readonly today: TodayReviewService) {}

  /** date 可空（默认今天）：排障与冒烟要看「明天会排什么」，不必改系统时间。 */
  @HttpCode(200)
  @Get('reviews/today')
  getToday(@Param('childId') childId: string, @Query('date') date: string | undefined, @Req() req: Request) {
    requireGateway(req)
    return this.today.get(childId, parseDateOrNow(date))
  }
}

/**
 * 内部端点：手工补跑每日计划（运维对账、集成测试用）。
 * date 可空——补跑历史某天时把计划日钉在当天，不用改系统时间。
 */
@Controller('internal/plan')
export class PlanInternalController {
  constructor(
    private readonly plan: PlanService,
    private readonly reconcile: ReconcileService,
  ) {}

  /**
   * 手工补跑当日计划；childId 仅供测试与排障。
   * 不带 date 就是「今天」；带 childId 只排那个孩子——别用它给全库排未来某天，
   * 那会把真实用户的计划一起挪走（集成测试踩过这个坑）。
   */
  @HttpCode(200)
  @Post('run')
  run(
    @Query('date') date: string | undefined,
    @Query('childId') childId: string | undefined,
    @Req() req: Request,
  ) {
    requireInternal(req)
    const now = date ? new Date(`${date}T05:00:00+08:00`) : new Date()
    return this.plan.runDailyPlan(now, childId)
  }

  /**
   * 手工对账：默认全部孩子，可只指定一个（排障时不想动别人）。
   * 事件丢了靠它收敛，不必等次日凌晨的定时任务。
   */
  @HttpCode(200)
  @Post('reconcile')
  reconcileNow(@Query('childId') childId: string | undefined, @Req() req: Request) {
    requireInternal(req)
    return this.reconcile.runReconcile(childId ? [childId] : undefined)
  }
}

@Controller()
export class ReviewHealthController {
  @Get('healthz')
  health() {
    return { ok: true }
  }
}
