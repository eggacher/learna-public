/**
 * 在线指标（S13 E 步）：确认页修改率 + 词表采纳辅助数据，internal 只读。
 * 口径（ADR-0003 评价四层·在线层）：修改率 = 被家长实际改过的资料 / 已确认资料，
 * 是抽取质量的业务信号——改得多说明抽取不准；词表采纳率由 tutor 卡片数与 task
 * 任务数分端点提供，报表页合并计算（跨服务不做 join，D1 纪律）。
 */
import { Controller, Get, HttpCode, Query, Req } from '@nestjs/common'
import type { Request } from 'express'
import { PrismaService } from '../prisma/prisma.module'
import { requireInternal } from './gateway-guard'

@Controller('internal')
export class OnlineStatsController {
  constructor(private readonly prisma: PrismaService) {}

  /** 确认页修改率：全量 + 近 30 天确认入库的资料。 */
  @Get('online-stats')
  @HttpCode(200)
  async stats(@Query('childId') childId: string | undefined, @Req() req: Request) {
    requireInternal(req)
    const base = {
      status: 'CONFIRMED',
      ...(childId ? { childId } : {}),
    }
    const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
    const [total, edited, recentTotal, recentEdited] = await Promise.all([
      this.prisma.material.count({ where: base }),
      this.prisma.material.count({ where: { ...base, draftEdited: true } }),
      this.prisma.material.count({ where: { ...base, confirmedAt: { gte: since } } }),
      this.prisma.material.count({ where: { ...base, confirmedAt: { gte: since }, draftEdited: true } }),
    ])
    return {
      confirmedTotal: total,
      draftEditedTotal: edited,
      draftEditedRatio: total === 0 ? null : Number((edited / total).toFixed(4)),
      recent: {
        confirmedTotal: recentTotal,
        draftEditedTotal: recentEdited,
        draftEditedRatio: recentTotal === 0 ? null : Number((recentEdited / recentTotal).toFixed(4)),
      },
    }
  }
}
