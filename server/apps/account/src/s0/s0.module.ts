/**
 * S0 保留端点：健康检查 / 冒烟调试。
 * 认证与档案已经迁入正式模块。
 */
import { Controller, Get, Injectable, Module, Req } from '@nestjs/common'
import type { Request } from 'express'
import { requireInternal } from '../children/internal'
import { PrismaService } from '../prisma/prisma.module'

@Injectable()
export class S0Service {
  constructor(
    private readonly prisma: PrismaService,
  ) {}

  async debugEvents(): Promise<{ events: { eventId: string; eventType: string; childId: string | null; traceId: string; occurredAt: string }[] }> {
    const rows = await this.prisma.s0DebugEvent.findMany({ orderBy: { consumedAt: 'desc' }, take: 20 })
    return { events: rows.map((r) => ({ eventId: r.eventId, eventType: r.eventType, childId: r.childId, traceId: r.traceId, occurredAt: r.occurredAt.toISOString() })) }
  }
}

@Controller()
export class S0Controller {
  constructor(private readonly s0: S0Service) {}

  @Get('internal/s0/debug-events')
  debugEvents(@Req() req: Request) {
    requireInternal(req)
    return this.s0.debugEvents()
  }

  @Get('healthz')
  health() {
    return { ok: true }
  }
}

@Module({
  providers: [S0Service],
  controllers: [S0Controller],
})
export class S0Module {}
