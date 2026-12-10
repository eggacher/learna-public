/**
 * 来源资格与错题移出/恢复（S5 C 小步）。
 *
 * 三条硬规则：
 * 1. 资格只作用在「来源」上，不扩张正式错题状态；一个来源被暂停/撤销，
 *    同题的其他有效来源不受牵连。
 * 2. 事件可能重复、乱序（D6）。判据是 revision，不是 occurredAt：
 *    旧 revision 一律丢弃，同 revision 视为已应用。
 * 3. 全部错误证据撤销后整题转为 REMOVED_BY_OVERTURNING；之后同题重新确认收录
 *    必须复用同一 mistakeId 并发布 mistake.restored，不能当普通重复静默处理。
 */
import { Inject, Injectable } from '@nestjs/common'
import { EVENT_BUS, EventBus, makeEnvelope } from '@server/bus'
import { EVENT_TYPES } from '@learna/contracts'
import type {
  GradingAppealResolvedPayload,
  GradingAppealSubmittedPayload,
  GradingOverturnedPayload,
  GradingPhotoGradedPayload,
  MistakeSourceRef,
} from '@learna/contracts'
import { newId } from '@server/http'
import { PrismaService } from '../prisma/prisma.module'

/** 单个来源处理结果，供测试与日志断言。 */
export type ApplyOutcome = 'APPLIED' | 'STALE' | 'IGNORED'

/** 批改侧题框结果 → 该来源应处的资格。 */
function eligibilityForResult(result: string): 'ACTIVE' | 'REVOKED' | 'SUSPENDED' {
  if (result === 'WRONG') return 'ACTIVE'
  // 改判为正确：错误证据作废
  if (result === 'CORRECT') return 'REVOKED'
  // UNDETERMINED 等：拿不准就暂停，不能当有效证据
  return 'SUSPENDED'
}

@Injectable()
export class EligibilityService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(EVENT_BUS) private readonly bus: EventBus,
  ) {}

  /** 申诉提交：暂停该来源，等复核结论。 */
  async onAppealSubmitted(payload: GradingAppealSubmittedPayload): Promise<ApplyOutcome> {
    return this.applyToSource(payload, 'SUSPENDED')
  }

  /** 复核结束：按最终结果恢复资格、保持暂停或撤销。 */
  async onAppealResolved(payload: GradingAppealResolvedPayload): Promise<ApplyOutcome> {
    return this.applyToSource(payload, eligibilityForResult(payload.newResult))
  }

  /** 改判为正确：该来源永久失效。 */
  async onOverturned(payload: GradingOverturnedPayload): Promise<ApplyOutcome> {
    return this.applyToSource(payload, 'REVOKED')
  }

  /**
   * 批改快照更新：只同步已有来源的资格，绝不因为收到快照就新增错题（卡片明确要求）。
   * 同一题框版本重复投递视为已应用。
   */
  async onPhotoGraded(payload: GradingPhotoGradedPayload): Promise<ApplyOutcome[]> {
    const outcomes: ApplyOutcome[] = []
    for (const frame of payload.frames) {
      outcomes.push(
        await this.applyToSource(
          { reportId: payload.reportId, childId: payload.childId, frameId: frame.frameId, revision: frame.revision },
          eligibilityForResult(frame.result),
        ),
      )
    }
    return outcomes
  }

  /**
   * 资格变更的唯一入口：版本比较 → 更新来源 → 必要时改整题状态 → 发事件。
   * 整个过程在一个事务里，避免「来源已改、整题状态没跟着改」的中间态。
   * INDEPENDENT 拆收后同一题框有多条来源（每小题一条），逐条处理、逐条发布。
   */
  private async applyToSource(
    ref: { childId: string; reportId: string; frameId: string; revision: number },
    next: 'ACTIVE' | 'SUSPENDED' | 'REVOKED',
  ): Promise<ApplyOutcome> {
    const plan = await this.prisma.$transaction(async (tx) => {
      // 与收录写入共用同一把按孩子的锁：避免资格更新与新增来源并发时读到半截状态。
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ref.childId}))`

      const sources = await tx.mistakeSource.findMany({
        where: {
          childId: ref.childId,
          sourceType: 'GRADING_REPORT',
          reportId: ref.reportId,
          frameId: ref.frameId,
        },
        include: { mistake: { select: { id: true, status: true } } },
      })
      // 从未收录过这道题：S5 不因事件自动建错题
      if (sources.length === 0) return { outcome: 'IGNORED' as const }
      // 乱序保护按组：同框来源同批写入，取组内最高版本比较。
      const latestRevision = Math.max(...sources.map((source) => source.revision))
      if (ref.revision < latestRevision) return { outcome: 'STALE' as const }
      const currentResult = next === 'REVOKED' ? 'CORRECT' : next === 'ACTIVE' ? 'WRONG' : null

      const touched: { source: (typeof sources)[number]; effective: 'ACTIVE' | 'SUSPENDED' | 'REVOKED' }[] = []
      for (const source of sources) {
        // 用户确认的巩固意愿独立于当前批改，改判不能撤销这份主动收录。
        const effective = source.collectionReason !== 'WRONG' ? 'ACTIVE' : next
        // 乱序保护：旧版本事件丢弃；同版本同状态视为已应用（重复投递）
        if (
          ref.revision === source.revision &&
          source.eligibility === effective &&
          (currentResult === null || source.currentResult === currentResult)
        ) {
          continue
        }
        await tx.mistakeSource.update({
          where: { id: source.id },
          data: {
            eligibility: effective,
            ...(currentResult ? { currentResult } : {}),
            revision: ref.revision,
            eligibilityVersion: { increment: 1 },
          },
        })
        touched.push({ source, effective })
      }
      if (touched.length === 0) return { outcome: 'IGNORED' as const }

      // 每个受影响的错题条目分别判定移出/恢复（拆收后一框的来源分属多条错题）。
      const entries = new Map<string, { mistakeId: string; entryChange: 'REMOVED' | 'RESTORED' | null }>()
      for (const { source } of touched) {
        if (entries.has(source.mistakeId)) continue
        const [activeCount, nonRevokedCount] = await Promise.all([
          tx.mistakeSource.count({ where: { mistakeId: source.mistakeId, eligibility: 'ACTIVE' } }),
          tx.mistakeSource.count({ where: { mistakeId: source.mistakeId, eligibility: { not: 'REVOKED' } } }),
        ])

        let entryChange: 'REMOVED' | 'RESTORED' | null = null
        if (activeCount === 0 && nonRevokedCount === 0 && source.mistake.status === 'ACTIVE') {
          // 只有「全部错误证据已撤销」才移出；还有复核中的来源就留着，只体现为整题 SUSPENDED。
          entryChange = 'REMOVED'
        } else if (activeCount > 0 && source.mistake.status === 'REMOVED_BY_OVERTURNING') {
          entryChange = 'RESTORED'
        }

        // 来源资格变化本身也改变整题事实，必须递增版本以区分乱序的暂停与恢复。
        await tx.mistakeEntry.update({ where: { id: source.mistakeId }, data: {
          version: { increment: 1 },
          ...(entryChange === 'REMOVED' ? { status: 'REMOVED_BY_OVERTURNING' } : {}),
          ...(entryChange === 'RESTORED' ? { status: 'ACTIVE' } : {}),
        } })
        entries.set(source.mistakeId, { mistakeId: source.mistakeId, entryChange })
      }

      return { outcome: 'APPLIED' as const, entries: [...entries.values()] }
    })

    if (plan.outcome === 'APPLIED') {
      const sourceRef: MistakeSourceRef = {
        type: 'GRADING_REPORT' as const,
        reportId: ref.reportId,
        frameId: ref.frameId,
        revision: ref.revision,
      }
      for (const entry of plan.entries) {
        await this.publishChange(ref.childId, entry.mistakeId, sourceRef, next, entry.entryChange)
      }
    }
    return plan.outcome
  }

  private async publishChange(
    childId: string,
    mistakeId: string,
    sourceRef: MistakeSourceRef,
    eligibility: 'ACTIVE' | 'SUSPENDED' | 'REVOKED',
    entryChange: 'REMOVED' | 'RESTORED' | null,
  ): Promise<void> {
    const mistake = await this.prisma.mistakeEntry.findUnique({
      where: { id: mistakeId },
      select: { version: true },
    })
    if (!mistake) return
    // 整题资格由本服务汇总（拍板 #6：无任一 ACTIVE 来源才整题暂停）；
    // 事务已提交，此 count 反映变更后的状态，S6 按字段分支不自行回查。
    const activeSourceCount = await this.prisma.mistakeSource.count({
      where: { mistakeId, eligibility: 'ACTIVE' },
    })
    const mistakeEligibility = activeSourceCount > 0 ? ('ACTIVE' as const) : ('SUSPENDED' as const)
    // 资格变更由 S4 的事件驱动，actor 记为系统而非孩子。
    const base = {
      actor: { type: 'SCHEDULER' as const, id: 'grading-event' },
      traceId: newId(),
      childId,
    }

    // 暂停与恢复合并成一个事件，用 state 区分，下游不用订阅两个近似事件。
    if (eligibility !== 'REVOKED') {
      await this.bus.publish(
        makeEnvelope({
          ...base,
          eventType: EVENT_TYPES.mistakeSourceEligibilityChanged,
          payload: { mistakeId, childId, sourceRef, state: eligibility, mistakeEligibility, version: mistake.version },
        }),
      )
    }
    if (entryChange === 'REMOVED') {
      await this.bus.publish(
        makeEnvelope({
          ...base,
          eventType: EVENT_TYPES.mistakeRemovedByOverturning,
          payload: { mistakeId, childId, sourceRef, reason: 'OVERTURNED', version: mistake.version },
        }),
      )
    }
    if (entryChange === 'RESTORED') {
      await this.bus.publish(
        makeEnvelope({
          ...base,
          eventType: EVENT_TYPES.mistakeRestored,
          payload: { mistakeId, childId, sourceRef, version: mistake.version },
        }),
      )
    }
  }
}
