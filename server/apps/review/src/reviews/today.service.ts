/**
 * 今日复习读侧：当日计划与进度快照。
 * 只读已排入今天的项；未排入的（AWAITING）不出现——「今天没安排」必须是明确的空，
 * 不能拿积压冒充今日计划（AC-025/AC-026）。
 */
import { Injectable } from '@nestjs/common'
import type { KnowledgePointView, ReviewTodayItem, TodayReviewView } from '@learna/contracts'
import { PrismaService } from '../prisma/prisma.module'
import { AccountLimitClient, InternalCallError } from './account.client'
import { dateOnly, shanghaiDate } from './schedules.service'

/** 上限读不到时的兜底：与 account 默认值一致，且明确标注不是当日生效值。 */
const FALLBACK_LIMIT = 10

@Injectable()
export class TodayReviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly limits: AccountLimitClient,
  ) {}

  async get(childId: string, now: Date = new Date()): Promise<TodayReviewView> {
    const today = shanghaiDate(now)
    let limit = FALLBACK_LIMIT
    try {
      limit = (await this.limits.fetchEffectiveLimit(childId)).reviewLimit
    } catch (error) {
      // 上限读不到不该让整个页面报错：按默认值展示计划，家长仍能看到今天做什么。
      if (!(error instanceof InternalCallError)) throw error
    }

    const rows = await this.prisma.reviewSchedule.findMany({
      where: {
        childId,
        plannedDate: dateOnly(today),
        status: { in: ['SCHEDULED_TODAY', 'COMPLETED_TODAY'] },
      },
      orderBy: [{ id: 'asc' }],
    })

    const items: ReviewTodayItem[] = rows.map((row) => ({
      scheduleId: row.id,
      mistakeId: row.mistakeId,
      subject: row.subject as ReviewTodayItem['subject'],
      knowledgePoint: (row.knowledgePoint ?? null) as KnowledgePointView | null,
      scheduleStatus: row.status as ReviewTodayItem['scheduleStatus'],
      completedToday: row.status === 'COMPLETED_TODAY',
    }))

    return {
      date: today,
      limit,
      items,
      doneCount: items.filter((item) => item.completedToday).length,
    }
  }
}
