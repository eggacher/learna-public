/**
 * 学情对账（每日 04:10 + internal 手工入口）：事件可能丢，「至少一次」不等于「一定到达」。
 *
 * 只做收敛，不做推测：拿 review 的作答真相与 mistake 的现行清单比对，
 * 把缺失的样本补上、把已作废/已移出/暂停的样本标对，再重算受影响知识点。
 * 任一上游取不到就跳过这个孩子——**绝不**拿半份或空清单去批量作废样本。
 */
import { Inject, Injectable } from '@nestjs/common'
import { logger } from '@server/log'
import { SCHEDULER, Scheduler } from '@server/scheduler'
import { PrismaService } from '../prisma/prisma.module'
import { ProjectionService } from './projection.service'
import { TruthClient } from './truth.client'

export interface ReconcileRunSummary {
  children: number
  skipped: number
  samplesCreated: number
  samplesInvalidated: number
  samplesExcluded: number
  samplesRestored: number
  mistakeRecords: number
  knowledgePoints: number
}

@Injectable()
export class InsightReconcileService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projection: ProjectionService,
    private readonly truth: TruthClient,
    @Inject(SCHEDULER) private readonly scheduler: Scheduler,
  ) {}

  register(): void {
    if (process.env.INSIGHT_RECONCILE_ENABLED === 'false') return
    this.scheduler.register({
      name: 'insight-reconcile',
      // 与 review 的 03:30 对账错开：它先收敛调度，本服务再按收敛后的作答状态核对
      cronTime: '10 4 * * *',
      handler: async () => {
        await this.run()
      },
    })
  }

  /** childIds 只给排障/测试用；since 供「只回补某段时间」的场景。 */
  async run(childIds?: string[], since?: string): Promise<ReconcileRunSummary> {
    const targets = childIds ?? (await this.collectTargets(since))

    const summary: ReconcileRunSummary = {
      children: 0,
      skipped: 0,
      samplesCreated: 0,
      samplesInvalidated: 0,
      samplesExcluded: 0,
      samplesRestored: 0,
      mistakeRecords: 0,
      knowledgePoints: 0,
    }

    for (const childId of targets) {
      const [attempts, mistakes, corrections] = await Promise.all([
        this.truth.listAttempts(childId, since),
        this.truth.listMistakes(childId),
        this.truth.listClassificationCorrections(childId),
      ])
      // 取不到真相就跳过：拿不到清单时「没有数据」与「上游故障」看起来一样，
      // 把它当成「这孩子什么都没有」会把已有投影全部抹平。
      if (!attempts || !mistakes || !corrections) {
        summary.skipped += 1
        continue
      }

      for (const correction of corrections) {
        await this.projection.onClassificationCorrected(correction)
      }
      const safeAttempts = attempts.map((attempt) => {
        const invalidated = attempt.knowledgePoint && corrections.some((correction) =>
          correction.mistakeId === attempt.mistakeId && correction.previousKnowledgePointId === attempt.knowledgePoint?.knowledgePointId
          && new Date(attempt.createdAt ?? attempt.attemptedAt) <= new Date(correction.correctedAt),
        )
        return invalidated ? { ...attempt, knowledgePoint: null } : attempt
      })
      const outcome = await this.projection.reconcile(childId, safeAttempts, mistakes)
      summary.children += 1
      summary.samplesCreated += outcome.samplesCreated
      summary.samplesInvalidated += outcome.samplesInvalidated
      summary.samplesExcluded += outcome.samplesExcluded
      summary.samplesRestored += outcome.samplesRestored
      summary.mistakeRecords += outcome.mistakeRecords
      summary.knowledgePoints += outcome.knowledgePoints
    }

    return summary
  }

  /**
   * 对账范围 = 本地档案 ∪ 上游有作答的孩子。
   * 只按本地档案遍历会漏掉「学情服务上线前就存在」的孩子——他们没有档案事件，
   * 却有真实作答，正是历史回补的对象。上游枚举失败时退回本地档案并告警，
   * 不假装本轮已经「全量核对」。
   */
  private async collectTargets(since?: string): Promise<string[]> {
    const registered = (
      await this.prisma.childRegistry.findMany({ select: { childId: true }, orderBy: { childId: 'asc' } })
    ).map((row) => row.childId)

    const upstream = await this.truth.listChildrenWithAttempts(since)
    if (!upstream) {
      logger.warn('[insight] 上游孩子清单取不到，本轮对账只覆盖本地档案')
      return registered
    }
    return [...new Set([...registered, ...upstream])].sort()
  }
}
