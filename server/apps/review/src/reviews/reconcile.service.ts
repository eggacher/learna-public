/**
 * 对账任务（每日 03:30）：事件是「至少一次」但可能丢，丢了不能让调度永远错下去。
 * 做法是以错题侧的现行清单为准，收敛三类偏差：
 *   1. 清单里已无效/已暂停，调度还活着 → 取消或暂停；
 *   2. 清单里已恢复 ACTIVE，调度还停在 SUSPENDED → 放回可复习；
 *   3. 清单里有、调度压根没有（收录事件丢了）→ 按 collectedAt 补建（仍按 D+1）。
 * 对账只做「收敛到事实」，不推测中间发生过什么，也不覆盖已有进度。
 */
import { Inject, Injectable } from '@nestjs/common'
import type { KnowledgePointView, MistakeCollectedPayload, MistakeSourceEligibilityChangedPayload } from '@learna/contracts'
import { SCHEDULER, Scheduler } from '@server/scheduler'
import { PrismaService } from '../prisma/prisma.module'
import { MistakeSnapshotClient, type MistakeListPage } from './mistake.client'
import { SchedulesService } from './schedules.service'

@Injectable()
export class ReconcileService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly schedules: SchedulesService,
    private readonly mistakes: MistakeSnapshotClient,
    @Inject(SCHEDULER) private readonly scheduler: Scheduler,
  ) {}

  register(): void {
    if (process.env.REVIEW_RECONCILE_ENABLED === 'false') return
    this.scheduler.register({
      name: 'review-reconcile',
      cronTime: '30 3 * * *',
      handler: async () => {
        await this.runReconcile()
      },
    })
  }

  /** 供手工补跑与集成测试调用；返回每个孩子的收敛计数，便于断言。 */
  async runReconcile(childIds?: string[]): Promise<{ children: number; cancelled: number; suspended: number; restored: number; backfilled: number }> {
    const targets =
      childIds ??
      (
        await this.prisma.reviewSchedule.findMany({ distinct: ['childId'], select: { childId: true } })
      ).map((row) => row.childId)

    const totals = { children: 0, cancelled: 0, suspended: 0, restored: 0, backfilled: 0 }
    for (const childId of targets) {
      const summary = await this.reconcileChild(childId)
      if (!summary) continue
      totals.children += 1
      totals.cancelled += summary.cancelled
      totals.suspended += summary.suspended
      totals.restored += summary.restored
      totals.backfilled += summary.backfilled
    }
    return totals
  }

  private async reconcileChild(childId: string) {
    const [page, corrections] = await Promise.all([
      this.mistakes.listActive(childId), this.mistakes.listClassificationCorrections(childId),
    ])
    // 取不到清单就跳过这个孩子：对账不能基于「空清单」把调度全取消。
    if (!page || !corrections) return null

    for (const correction of corrections) {
      await this.schedules.onClassificationCorrected(correction)
    }

    const byId = new Map(page.items.map((item) => [item.mistakeId, item]))
    const schedules = await this.prisma.reviewSchedule.findMany({
      where: { childId },
      select: { mistakeId: true, status: true, sourceVersion: true },
    })
    const known = new Set(schedules.map((row) => row.mistakeId))

    let cancelled = 0
    let suspended = 0
    let restored = 0
    let backfilled = 0

    for (const schedule of schedules) {
      const current = byId.get(schedule.mistakeId)
      if (!current) {
        // 清单里没有：要么已移出、要么已恢复但这次没取全 —— 只处理明确「不在清单」的情况。
        if (schedule.status !== 'CANCELLED') {
          if (await this.schedules.reconcileCancel(childId, schedule.mistakeId)) cancelled += 1
        }
        continue
      }
      if (current.version > schedule.sourceVersion && current.knowledgePoint) {
        await this.schedules.onCollected(collectedPayload(childId, current))
      }
      if (current.eligibility === 'SUSPENDED') {
        if (schedule.status !== 'SUSPENDED' && schedule.status !== 'CANCELLED') {
          await this.schedules.onEligibilityChanged(eligibilityPayload(childId, schedule, 'SUSPENDED'))
          suspended += 1
        }
        continue
      }
      if (schedule.status === 'SUSPENDED') {
        await this.schedules.onEligibilityChanged(eligibilityPayload(childId, schedule, 'ACTIVE'))
        restored += 1
      }
    }

    // 反向补建：清单里有、调度没有（收录事件丢了）。
    for (const item of page.items) {
      if (known.has(item.mistakeId)) continue
      // 分类未完成的先不建：出题与知识点都要它，等下一次对账即可。
      if (!item.knowledgePoint) continue
      await this.schedules.onCollected(collectedPayload(childId, item))
      backfilled += 1
    }

    return { cancelled, suspended, restored, backfilled }
  }
}

/** 对账用的合成事件：版本沿用调度已应用的版本，避免把「收敛」当成新事件覆盖进度。 */
function eligibilityPayload(
  childId: string,
  schedule: { mistakeId: string; sourceVersion: number },
  state: 'ACTIVE' | 'SUSPENDED',
): MistakeSourceEligibilityChangedPayload {
  return {
    mistakeId: schedule.mistakeId,
    childId,
    // 对账不针对单条来源，用占位来源表示「整题资格」；
    // 复习侧只看 mistakeEligibility，不看这条来源字段。
    sourceRef: { type: 'GRADING_REPORT', reportId: 'reconcile', frameId: 'reconcile', revision: schedule.sourceVersion },
    state,
    mistakeEligibility: state,
    version: schedule.sourceVersion,
  }
}

function collectedPayload(childId: string, item: MistakeListPage['items'][number]): MistakeCollectedPayload {
  return {
    mistakeId: item.mistakeId,
    childId,
    subject: item.subject,
    knowledgePoint: item.knowledgePoint as KnowledgePointView,
    sourceRef: { type: 'GRADING_REPORT', reportId: 'reconcile', frameId: 'reconcile', revision: 1 },
    collectedAt: item.collectedAt,
    version: item.version,
  }
}
