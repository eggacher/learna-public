/**
 * 作答快照（S7 学情对账用）：按孩子列出「已判定」的作答真相。
 *
 * 为什么需要它：事件是「至少一次」投递，丢了就永远缺样本，学情会长期少算。
 * 对账以本服务的库为准——学情投影是派生数据，不能反过来给事实定标准（D1）。
 * 只读、分页、只带投影需要的字段；游标用 ULID 主键，天然按创建序推进。
 */
import { Injectable } from '@nestjs/common'
import type { KnowledgePointView, ListReviewAttemptSnapshotResponse } from '@learna/contracts'
import { PrismaService } from '../prisma/prisma.module'

const DEFAULT_LIMIT = 100
const MAX_LIMIT = 200

@Injectable()
export class AttemptsSnapshotService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * 有已判定作答的孩子清单：全量回补的入口。
   * 为什么需要它：孩子的档案事件可能发生在学情服务上线之前，学情库里根本没有这个孩子，
   * 只按本地档案遍历会永远漏掉他们——那正是「历史回补」要解决的事。
   */
  async listChildren(since: string | undefined): Promise<string[]> {
    const sinceDate = parseSince(since)
    const rows = await this.prisma.reviewAttempt.findMany({
      where: {
        status: { in: ['JUDGED', 'INVALIDATED'] },
        ...(sinceDate ? { createdAt: { gte: sinceDate } } : {}),
      },
      distinct: ['childId'],
      select: { childId: true },
      orderBy: { childId: 'asc' },
    })
    return rows.map((row) => row.childId)
  }

  /** since 可选：不传就是全量回补；传了就只核对这个时间之后创建的作答。 */
  async list(childId: string, since: string | undefined, cursor: string | undefined, limit: string | undefined): Promise<ListReviewAttemptSnapshotResponse> {
    const take = parseLimit(limit)
    const sinceDate = parseSince(since)

    const rows = await this.prisma.reviewAttempt.findMany({
      where: {
        childId,
        // 只核对有结论的作答：生成中/待判定的作答还没有学情含义
        status: { in: ['JUDGED', 'INVALIDATED'] },
        ...(sinceDate ? { createdAt: { gte: sinceDate } } : {}),
        ...(cursor ? { id: { gt: cursor } } : {}),
      },
      orderBy: { id: 'asc' },
      take: take + 1,
    })

    const page = rows.slice(0, take)
    return {
      items: page.map((row) => ({
        attemptId: row.id,
        scheduleId: row.scheduleId,
        mistakeId: row.mistakeId,
        knowledgePoint: row.knowledgePointInvalidatedAt ? null : (row.mainKnowledgePoint as KnowledgePointView | null) ?? null,
        result: row.result as 'CORRECT' | 'WRONG' | 'UNDETERMINED' | null,
        hintUsed: row.hintUsed,
        // 与事件同源：判定时间；判定时间缺失时退回提交/创建时间，保证单调
        attemptedAt: (row.judgedAt ?? row.submittedAt ?? row.createdAt).toISOString(),
        createdAt: row.createdAt.toISOString(),
        invalidated: row.status === 'INVALIDATED',
      })),
      nextCursor: rows.length > take ? page[page.length - 1]!.id : null,
    }
  }
}

function parseLimit(raw: string | undefined): number {
  if (!raw) return DEFAULT_LIMIT
  const parsed = Number(raw)
  if (!Number.isInteger(parsed) || parsed <= 0) return DEFAULT_LIMIT
  return Math.min(parsed, MAX_LIMIT)
}

/** since 非法就当没传：对账宁可多核对几条，也不要因为参数笔误漏掉数据。 */
function parseSince(raw: string | undefined): Date | null {
  if (!raw) return null
  const date = new Date(raw)
  return Number.isNaN(date.getTime()) ? null : date
}
