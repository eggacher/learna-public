/**
 * 调度写入侧：消费错题侧四个事件（建调度 / 来源暂停恢复 / 改判移出 / 恢复）。
 *
 * 幂等三层（缺一不可）：
 * 1. eventId 去重（D6，至少一次投递）；
 * 2. childId+mistakeId 唯一约束（同题重复收录不产生重复复习项）；
 * 3. sourceVersion 收敛（迟到/乱序的旧事件必须被丢弃）。
 */
import { Inject, Injectable } from '@nestjs/common'
import {
  EVENT_TYPES,
  type KnowledgePointView,
  type MistakeCollectedPayload,
  type MistakeClassificationCorrectedPayload,
  type MistakeRemovedByOverturningPayload,
  type MistakeRestoredPayload,
  type MistakeSourceEligibilityChangedPayload,
  type MistakeSubject,
} from '@learna/contracts'
import { EVENT_BUS, EventBus, makeEnvelope } from '@server/bus'
import { newId } from '@server/http'
import { PrismaService } from '../prisma/prisma.module'
import { Prisma } from '../generated/client'
import { canTransition, type ReviewScheduleStatus } from './schedule-status'
import { INITIAL_SM2, firstReviewDateOf } from './sm2'
import { MistakeSnapshotClient } from './mistake.client'

type TransitionOptions = {
  reason: string
  suspendedReason: string | null
  releaseSlot: boolean
  sourceVersion: number
  resetProgress?: boolean
  nextReviewDate?: string
}

/** 上海日历日字符串 → @db.Date 用的 UTC 零点容器（D7）。 */
export function dateOnly(date: string): Date {
  return new Date(`${date}T00:00:00Z`)
}

export function shanghaiDate(at: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at)
}

@Injectable()
export class SchedulesService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(EVENT_BUS) private readonly bus: EventBus,
    private readonly snapshots: MistakeSnapshotClient,
  ) {}

  /** 撤销旧知识点归属，不更改生成题、作答与 SM-2 进度。 */
  async onClassificationCorrected(payload: MistakeClassificationCorrectedPayload): Promise<void> {
    const correctedAt = new Date(payload.correctedAt)
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${payload.childId}), hashtext(${payload.mistakeId}))`
      await tx.classificationCorrection.upsert({ where: { id: payload.correctionId }, update: {}, create: {
        id: payload.correctionId, childId: payload.childId, mistakeId: payload.mistakeId,
        previousKnowledgePointId: payload.previousKnowledgePointId, correctedAt, version: payload.version,
      } })
      await tx.reviewSchedule.updateMany({
        where: { childId: payload.childId, mistakeId: payload.mistakeId, sourceVersion: { lte: payload.version } },
        data: { knowledgePoint: Prisma.DbNull, sourceVersion: payload.version },
      })
      // 历史快照保留原值用于审计；只有纠正之前、确实挂过旧节点的作答取消学情归属。
      await tx.reviewAttempt.updateMany({
        where: { childId: payload.childId, mistakeId: payload.mistakeId, createdAt: { lte: correctedAt },
          knowledgePointInvalidatedAt: null, mainKnowledgePoint: { path: ['knowledgePointId'], equals: payload.previousKnowledgePointId } },
        data: { knowledgePointInvalidatedAt: correctedAt },
      })
    })
  }

  /** 新错题建调度：nextReviewDate = 收录日 + 1（已拍板 D+1）。 */
  async onCollected(payload: MistakeCollectedPayload): Promise<void> {
    // 收录日按 collectedAt 算，不按事件到达日：分类退避跨天时不把 D+1 往后推。
    const collectedDate = shanghaiDate(new Date(payload.collectedAt))
    const firstReviewDate = firstReviewDateOf(collectedDate)

    // 快照只是出题输入，取不到也要建调度——事件里已有学科与知识点，
    // 后续出题会再补取一次，不该让错题服务短暂不可用把「收录」变成失败。
    const snapshot = await this.snapshots.fetchSnapshot(payload.childId, payload.mistakeId)

    const scheduleId = newId()
    const created = await this.prisma.$transaction(async (tx) => {
        // 同一错题的纠正与收录串行化，旧事件无论先后到达都不能恢复错误分类。
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${payload.childId}), hashtext(${payload.mistakeId}))`
        const newerCorrection = await tx.classificationCorrection.findFirst({ where: {
          childId: payload.childId, mistakeId: payload.mistakeId, version: { gte: payload.version },
        }, select: { id: true } })
        if (newerCorrection) return false
        const existing = await tx.reviewSchedule.findUnique({
          where: { childId_mistakeId: { childId: payload.childId, mistakeId: payload.mistakeId } }, select: { id: true },
        })
        if (existing) {
          await tx.reviewSchedule.updateMany({ where: { id: existing.id, sourceVersion: { lt: payload.version } },
            data: { subject: payload.subject, knowledgePoint: (payload.knowledgePoint ?? undefined) as never, sourceVersion: payload.version } })
          return false
        }
        const watermark = await tx.sourceEligibilityWatermark.findUnique({
          where: { childId_mistakeId: { childId: payload.childId, mistakeId: payload.mistakeId } },
        })
        // 资格事件可能先到；取不到错题快照时也不能把已暂停的题排进复习。
        const snapshotIsLatest = snapshot && snapshot.version >= Math.max(payload.version, watermark?.sourceVersion ?? 0)
        if (snapshotIsLatest && snapshot.status !== 'ACTIVE') return false
        const currentEligibility = snapshotIsLatest ? snapshot.eligibility
          : watermark && watermark.sourceVersion >= payload.version ? watermark.state : 'ACTIVE'
        if (currentEligibility === 'REMOVED') return false
        const initialStatus = currentEligibility === 'SUSPENDED' ? 'SUSPENDED' : 'AWAITING'
        await tx.reviewSchedule.create({
          data: {
            id: scheduleId,
            childId: payload.childId,
            mistakeId: payload.mistakeId,
            subject: payload.subject,
            knowledgePoint: (payload.knowledgePoint ?? null) as never,
            sourceRef: (payload.sourceRef ?? null) as never,
            sourceQuestion: snapshot?.question ?? null,
            sourceStudentAnswer: snapshot?.studentAnswer ?? null,
            sourceExplanation: snapshot?.explanation ?? null,
            sourceVersion: Math.max(payload.version, watermark?.sourceVersion ?? 0, snapshotIsLatest ? snapshot.version : 0),
            status: initialStatus,
            suspendedReason: initialStatus === 'SUSPENDED' ? 'APPEAL_PENDING' : null,
            repetition: INITIAL_SM2.repetition,
            easeFactor: INITIAL_SM2.easeFactor,
            intervalDays: INITIAL_SM2.intervalDays,
            firstReviewDate: dateOnly(firstReviewDate),
            nextReviewDate: dateOnly(firstReviewDate),
          },
        })
        await tx.reviewScheduleTransition.create({
          data: { id: newId(), scheduleId, seq: 1, fromStatus: null, toStatus: initialStatus, reason: 'MISTAKE_COLLECTED' },
        })
        return true
      })
    if (!created) {
      return
    }

    await this.bus.publish(
      makeEnvelope({
        eventType: EVENT_TYPES.reviewScheduleCreated,
        actor: { type: 'SCHEDULER', id: 'review-collect-consumer' },
        traceId: newId(),
        childId: payload.childId,
        payload: {
          scheduleId,
          childId: payload.childId,
          mistakeId: payload.mistakeId,
          firstReviewDate,
          knowledgePoint: payload.knowledgePoint ?? null,
          version: 1,
        },
      }),
    )
  }

  /**
   * 来源资格变化。已拍板（2026-10-31）：只看事件里的 mistakeEligibility（整题资格），
   * 不自行回查推断——多来源下一个来源暂停不代表整题失效。
   */
  async onEligibilityChanged(payload: MistakeSourceEligibilityChangedPayload): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${payload.childId}), hashtext(${payload.mistakeId}))`
      const key = { childId: payload.childId, mistakeId: payload.mistakeId }
      const previous = await tx.sourceEligibilityWatermark.findUnique({ where: { childId_mistakeId: key } })
      if (previous && payload.version < previous.sourceVersion) return
      await tx.sourceEligibilityWatermark.upsert({ where: { childId_mistakeId: key },
        create: { ...key, state: payload.mistakeEligibility, sourceVersion: payload.version },
        update: { state: payload.mistakeEligibility, sourceVersion: payload.version } })

      const schedule = await tx.reviewSchedule.findUnique({ where: { childId_mistakeId: key } })
      if (!schedule || payload.version < schedule.sourceVersion) return
      const current = schedule.status as ReviewScheduleStatus
      if (payload.mistakeEligibility === 'SUSPENDED' && current !== 'SUSPENDED' && current !== 'CANCELLED') {
        await this.transitionInTransaction(tx, schedule.id, current, 'SUSPENDED', {
          reason: 'APPEAL_PENDING', suspendedReason: 'APPEAL_PENDING', releaseSlot: true, sourceVersion: payload.version,
        })
      } else if (payload.mistakeEligibility === 'ACTIVE' && current === 'SUSPENDED') {
        await this.transitionInTransaction(tx, schedule.id, current, 'AWAITING', {
          reason: 'SOURCE_RESTORED', suspendedReason: null, releaseSlot: true, sourceVersion: payload.version,
        })
      } else {
        await tx.reviewSchedule.update({ where: { id: schedule.id }, data: { sourceVersion: payload.version } })
      }
    })
  }

  /** 改判移出：取消调度、作废受影响作答，并发取消 + 作废事件。 */
  async onRemovedByOverturning(payload: MistakeRemovedByOverturningPayload): Promise<void> {
    if (!await this.rememberLifecycleState(payload.childId, payload.mistakeId, payload.version, 'REMOVED')) return
    const schedule = await this.prisma.reviewSchedule.findUnique({
      where: { childId_mistakeId: { childId: payload.childId, mistakeId: payload.mistakeId } },
    })
    if (!schedule) return
    if (payload.version < schedule.sourceVersion) return

    const current = schedule.status as ReviewScheduleStatus
    if (current !== 'CANCELLED') {
      await this.transition(schedule.id, current, 'CANCELLED', {
        reason: 'MISTAKE_REMOVED_BY_OVERTURNING',
        suspendedReason: null,
        releaseSlot: true,
        sourceVersion: payload.version,
      })
    }

    // 作废该调度下未作废的作答：改判后这些结果不再代表孩子的真实水平。
    const attempts = await this.prisma.reviewAttempt.findMany({
      where: { scheduleId: schedule.id, status: { not: 'INVALIDATED' } },
      select: { id: true, mainKnowledgePoint: true },
    })
    for (const attempt of attempts) {
      await this.prisma.reviewAttempt.update({
        where: { id: attempt.id },
        data: { status: 'INVALIDATED' },
      })
      await this.bus.publish(
        makeEnvelope({
          eventType: EVENT_TYPES.reviewAttemptInvalidated,
          actor: { type: 'SCHEDULER', id: 'review-overturn-consumer' },
          traceId: newId(),
          childId: payload.childId,
          payload: {
            attemptId: attempt.id,
            scheduleId: schedule.id,
            childId: payload.childId,
            mistakeId: payload.mistakeId,
            knowledgePoint: (attempt.mainKnowledgePoint ?? null) as KnowledgePointView | null,
            reason: 'CORRECTED',
          },
        }),
      )
    }

    await this.bus.publish(
      makeEnvelope({
        eventType: EVENT_TYPES.reviewScheduleCancelled,
        actor: { type: 'SCHEDULER', id: 'review-overturn-consumer' },
        traceId: newId(),
        childId: payload.childId,
        payload: {
          scheduleId: schedule.id,
          childId: payload.childId,
          mistakeId: payload.mistakeId,
          reason: 'MISTAKE_REMOVED_BY_OVERTURNING',
          version: schedule.version,
        },
      }),
    )
  }

  /** 错题恢复（移出后再错、孩子重新确认）：同一 scheduleId 恢复并重置进度。 */
  async onRestored(payload: MistakeRestoredPayload): Promise<void> {
    if (!await this.rememberLifecycleState(payload.childId, payload.mistakeId, payload.version, 'ACTIVE')) return
    const schedule = await this.prisma.reviewSchedule.findUnique({
      where: { childId_mistakeId: { childId: payload.childId, mistakeId: payload.mistakeId } },
    })
    if (!schedule) return
    if (payload.version < schedule.sourceVersion) return

    const current = schedule.status as ReviewScheduleStatus
    if (!canTransition(current, 'AWAITING')) {
      // 已经是 AWAITING/可复习状态：只推进版本，不重复重置进度（重置会抹掉已有间隔）。
      await this.prisma.reviewSchedule.update({
        where: { id: schedule.id },
        data: { sourceVersion: payload.version },
      })
      return
    }

    // 恢复后从 D+1 重新起算（已拍板：进度重置回首次，历史 attempts 保留）。
    const nextReviewDate = firstReviewDateOf(shanghaiDate())
    await this.transition(schedule.id, current, 'AWAITING', {
      reason: 'MISTAKE_RESTORED',
      suspendedReason: null,
      releaseSlot: true,
      sourceVersion: payload.version,
      resetProgress: true,
      nextReviewDate,
    })
  }

  /** 即使尚无调度，也要记住移出/恢复，防止旧收录事件迟到后复活。 */
  private async rememberLifecycleState(childId: string, mistakeId: string, version: number, state: 'REMOVED' | 'ACTIVE'): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${childId}), hashtext(${mistakeId}))`
      const key = { childId, mistakeId }
      const previous = await tx.sourceEligibilityWatermark.findUnique({ where: { childId_mistakeId: key } })
      if (previous && previous.sourceVersion > version) return false
      await tx.sourceEligibilityWatermark.upsert({ where: { childId_mistakeId: key },
        create: { ...key, state, sourceVersion: version }, update: { state, sourceVersion: version } })
      return true
    })
  }

  /**
   * 对账取消：事件丢了但错题已不在有效清单里，按错题侧现状收敛。
   * 与改判移出同一条路径，只是原因码不同，便于在迁移日志里区分「事件驱动」与「对账修复」。
   */
  async reconcileCancel(childId: string, mistakeId: string): Promise<boolean> {
    const schedule = await this.prisma.reviewSchedule.findUnique({
      where: { childId_mistakeId: { childId, mistakeId } },
    })
    if (!schedule || schedule.status === 'CANCELLED') return false

    await this.transition(schedule.id, schedule.status as ReviewScheduleStatus, 'CANCELLED', {
      reason: 'MISTAKE_CANCELLED',
      suspendedReason: null,
      releaseSlot: true,
      sourceVersion: schedule.sourceVersion,
    })
    await this.bus.publish(
      makeEnvelope({
        eventType: EVENT_TYPES.reviewScheduleCancelled,
        actor: { type: 'SCHEDULER', id: 'review-reconcile' },
        traceId: newId(),
        childId,
        payload: {
          scheduleId: schedule.id,
          childId,
          mistakeId,
          reason: 'MISTAKE_CANCELLED',
          version: schedule.version + 1,
        },
      }),
    )
    return true
  }

  /** 统一迁移出口：写日志 + 递增版本，保证 AC-028 的「可追溯」。 */
  private async transition(
    scheduleId: string,
    from: ReviewScheduleStatus,
    to: ReviewScheduleStatus,
    options: TransitionOptions,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => this.transitionInTransaction(tx, scheduleId, from, to, options))
  }

  private async transitionInTransaction(
    tx: Prisma.TransactionClient, scheduleId: string, from: ReviewScheduleStatus,
    to: ReviewScheduleStatus, options: TransitionOptions,
  ): Promise<void> {
      const last = await tx.reviewScheduleTransition.findFirst({
        where: { scheduleId },
        orderBy: { seq: 'desc' },
        select: { seq: true },
      })
      const row = await tx.reviewSchedule.findUnique({ where: { id: scheduleId }, select: { version: true } })
      await tx.reviewSchedule.update({
        where: { id: scheduleId },
        data: {
          status: to,
          suspendedReason: options.suspendedReason,
          plannedDate: options.releaseSlot ? null : undefined,
          version: (row?.version ?? 1) + 1,
          sourceVersion: options.sourceVersion,
          ...(options.resetProgress
            ? {
                repetition: INITIAL_SM2.repetition,
                easeFactor: INITIAL_SM2.easeFactor,
                intervalDays: INITIAL_SM2.intervalDays,
              }
            : {}),
          ...(options.nextReviewDate
            ? { nextReviewDate: dateOnly(options.nextReviewDate), firstReviewDate: dateOnly(options.nextReviewDate) }
            : {}),
        },
      })
      await tx.reviewScheduleTransition.create({
        data: {
          id: newId(),
          scheduleId,
          seq: (last?.seq ?? 0) + 1,
          fromStatus: from,
          toStatus: to,
          reason: options.reason,
        },
      })
  }
}

/** 事件 payload 里的学科透传类型（避免 any）。 */
export type CollectedSubject = MistakeSubject
