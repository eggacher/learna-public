/**
 * tutor 内部统计，internal 只读：
 * - 词表卡片展示量（S13 E 步）：采纳率 = DICTATION 任务数（task 端点）/ 卡片展示数（本端点），
 *   跨服务不 join（D1 纪律），报表页拉两端点合并计算；
 * - 解惑质量代理指标（S32）：口径见 tutor-quality.ts，页面只放聚合数字。
 */
import { Controller, Get, HttpCode, Query, Req } from '@nestjs/common'
import type { Request } from 'express'
import { ProblemError } from '@server/http'
import { PrismaService } from '../prisma/prisma.module'
import { parseDictationCard } from './tutor-view'
import { summarizeTutorQuality, type TutorQualitySummary } from './tutor-quality'

/** 近期窗口：与报表页其余指标的「近 30 天」一致。 */
const RECENT_WINDOW_MS = 30 * 24 * 60 * 60 * 1000
/** 质量统计取最近这么多条消息：量级是千级，内存里算；超出部分只影响最早一段的全量值。 */
const QUALITY_SCAN_LIMIT = 5000

function requireInternalToken(req: Request): void {
  if (req.headers['x-internal-token'] !== (process.env.INTERNAL_TOKEN ?? 'dev-internal-change-me')) {
    throw new ProblemError(401, 'TUTOR_INTERNAL_UNAUTHORIZED', '内部令牌无效')
  }
}

@Controller('internal')
export class TutorInternalController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('dictation-cards')
  @HttpCode(200)
  async dictationCards(@Query('childId') childId: string | undefined, @Req() req: Request) {
    requireInternalToken(req)
    // 卡片量级是百级的，直接取回内存里用与对外视图同一套判定（parseDictationCard），
    // 保证「什么算一张有效卡片」只有一份口径
    const rows = await this.prisma.chatMessage.findMany({
      where: { role: 'ASSISTANT', ...(childId ? { childId } : {}), dictationCard: { not: undefined } },
      select: { childId: true, createdAt: true, dictationCard: true },
      orderBy: { createdAt: 'desc' },
      take: 2000,
    })
    const since = new Date(Date.now() - RECENT_WINDOW_MS)
    let cardsShown = 0
    let recentCardsShown = 0
    const childIds = new Set<string>()
    for (const row of rows) {
      const { card, wordCard } = parseDictationCard(row.dictationCard)
      // 板块卡与词条确认卡（S26/S27）都能直接点「开始听写」建任务，分子含两者建的任务，分母也得都算
      if (!card && !wordCard) continue
      cardsShown += 1
      childIds.add(row.childId)
      if (row.createdAt >= since) recentCardsShown += 1
    }
    return { cardsShown, recentCardsShown, children: childIds.size }
  }

  @Get('tutor-quality')
  @HttpCode(200)
  async tutorQuality(@Query('childId') childId: string | undefined, @Req() req: Request): Promise<TutorQualitySummary> {
    requireInternalToken(req)
    const rows = await this.prisma.chatMessage.findMany({
      where: childId ? { childId } : {},
      select: {
        messageId: true,
        sessionId: true,
        role: true,
        intent: true,
        stillStuck: true,
        fullSolution: true,
        replyState: true,
        clarificationOptions: true,
        turnTrace: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
      take: QUALITY_SCAN_LIMIT,
    })
    return summarizeTutorQuality(
      rows.map((row) => ({
        messageId: row.messageId,
        sessionId: row.sessionId,
        role: row.role,
        intent: row.intent,
        stillStuck: row.stillStuck,
        hasFullSolution: row.fullSolution !== null,
        replyState: row.replyState,
        hasClarificationOptions: row.clarificationOptions !== null,
        turnTrace: row.turnTrace,
        createdAt: row.createdAt,
      })),
      new Date(Date.now() - RECENT_WINDOW_MS),
    )
  }
}
