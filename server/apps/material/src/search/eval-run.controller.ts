/**
 * 评测快照（E 步）：离线评测脚本与门禁确定性用例把每轮指标落这里，报表页读。
 * 写入侧只有 internal 端点（评测脚本/测试持内部令牌），报表读同端点。
 */
import { Body, Controller, Get, HttpCode, Param, Post, Query, Req } from '@nestjs/common'
import type { Request } from 'express'
import { ProblemError, newId } from '@server/http'
import { PrismaService } from '../prisma/prisma.module'
import { requireInternal } from '../materials/gateway-guard'

/** TUTOR_CLASSIFY：解惑分类器离线评测（S32 拍板 7），借用本表存快照，接受跨上下文的代价换零新表。 */
const EVAL_LAYERS = ['INGESTION', 'RETRIEVAL', 'GENERATION', 'ONLINE', 'TUTOR_CLASSIFY'] as const

@Controller('internal/eval-runs')
export class EvalRunController {
  constructor(private readonly prisma: PrismaService) {}

  /** 落一轮评测快照：layer 取 EVAL_LAYERS 之一，metrics 任意键值（recall_at_5、mrr…）。 */
  @Post()
  @HttpCode(201)
  async create(@Body() body: unknown, @Req() req: Request) {
    requireInternal(req)
    const data = body as Record<string, unknown> | null
    const layer = String(data?.layer ?? '')
    if (!EVAL_LAYERS.includes(layer as (typeof EVAL_LAYERS)[number])) {
      throw new ProblemError(400, 'EVAL_LAYER_INVALID', `评测层必须是 ${EVAL_LAYERS.join('/')} 之一`)
    }
    const metrics = data?.metrics
    if (!metrics || typeof metrics !== 'object' || Array.isArray(metrics)) {
      throw new ProblemError(400, 'EVAL_METRICS_INVALID', 'metrics 必须是对象')
    }
    const run = await this.prisma.evalRun.create({
      data: {
        id: newId(),
        layer,
        metrics: metrics as Record<string, number | string>,
        goldenSetVersion: typeof data?.goldenSetVersion === 'string' ? data.goldenSetVersion : null,
      },
    })
    return { id: run.id, createdAt: run.createdAt.toISOString() }
  }

  /** 报表读：按层取最近若干轮快照（时间倒序）。 */
  @Get()
  @HttpCode(200)
  async list(@Query('layer') layer: string | undefined, @Query('limit') limit: string | undefined, @Req() req: Request) {
    requireInternal(req)
    const runs = await this.prisma.evalRun.findMany({
      where: layer ? { layer } : undefined,
      orderBy: { createdAt: 'desc' },
      take: Math.min(Math.max(Number(limit ?? 50), 1), 200),
    })
    return {
      runs: runs.map((run) => ({
        id: run.id,
        layer: run.layer,
        metrics: run.metrics,
        goldenSetVersion: run.goldenSetVersion,
        createdAt: run.createdAt.toISOString(),
      })),
    }
  }
}
