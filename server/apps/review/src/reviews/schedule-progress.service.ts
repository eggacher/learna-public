/**
 * 判定 → 调度的进度接线（C 步）：只有「有效作答」推进 SM-2，且留好回滚快照。
 *
 * 有效作答 = 判定明确（CORRECT/WRONG）且提交前没用过提示。
 * 判不了（UNDETERMINED）、用过提示、题目本身无效：不推进也不重置（AC-028、AC-062），
 * 调度仍留在今日计划里，孩子可以再交一次或换文字作答。
 *
 * 更正/作废要能回到「判定前」，所以每次推进前把进度快照写进 attempt；
 * 回滚时按快照恢复，并把该调度之后基于旧状态算出的作答一并作废（它们不再是真实水平）。
 */
import { Inject, Injectable } from '@nestjs/common'
import { EVENT_TYPES, type KnowledgePointView } from '@learna/contracts'
import { EVENT_BUS, EventBus, makeEnvelope } from '@server/bus'
import { newId } from '@server/http'
import { Prisma } from '../generated/client'
import { PrismaService } from '../prisma/prisma.module'
import { dateOnly, shanghaiDate } from './schedules.service'
import { applyOutcome, nextReviewDate, type Sm2Outcome, type Sm2State } from './sm2'

/** 判定前快照：回滚只需这几项，多余字段会让快照随表结构漂移。 */
interface ProgressSnapshot {
  repetition: number
  easeFactor: number
  intervalDays: number
  nextReviewDate: string
  status: string
  plannedDate: string | null
}

export type VerdictOutcome = 'CORRECT' | 'WRONG' | 'UNDETERMINED'

@Injectable()
export class ScheduleProgressService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(EVENT_BUS) private readonly bus: EventBus,
  ) {}

  /**
   * 判定落库后调用：有效作答推进进度并置「今日已完成」，否则原地不动。
   * 返回是否真的推进了，便于调用方断言与日志。
   */
  async applyJudgement(attemptId: string, result: VerdictOutcome): Promise<boolean> {
    const attempt = await this.prisma.reviewAttempt.findUnique({ where: { id: attemptId } })
    if (!attempt || !attempt.scheduleId) return false
    // 用过提示的作答不驱动进度：它证不了「会不会」，但记录仍保留（AC-062）。
    if (result === 'UNDETERMINED' || attempt.hintUsed) return false
    if (attempt.progressApplied) return false

    const schedule = await this.prisma.reviewSchedule.findUnique({ where: { id: attempt.scheduleId } })
    // 暂停/取消后到达的判定不改状态机：迟到的判定不该把取消的调度复活。
    if (!schedule || schedule.status === 'CANCELLED' || schedule.status === 'SUSPENDED') return false

    const today = shanghaiDate()
    const snapshot = snapshotOf(schedule)
    const next = applyOutcome(toSm2State(schedule), result as Sm2Outcome)
    const nextDate = nextReviewDate(today, next.intervalDays)

    await this.prisma.$transaction(async (tx) => {
      await this.writeSchedule(tx, schedule.id, {
        status: 'COMPLETED_TODAY',
        // 完成当天仍占当日名额（重跑计划不会补进新题），跨日再回落 AWAITING
        plannedDate: schedule.plannedDate ?? dateOnly(today),
        repetition: next.repetition,
        easeFactor: next.easeFactor,
        intervalDays: next.intervalDays,
        nextReviewDate: dateOnly(nextDate),
        version: schedule.version + 1,
      })
      await tx.reviewScheduleTransition.create({
        data: {
          id: newId(),
          scheduleId: schedule.id,
          seq: await nextSeq(tx, schedule.id),
          fromStatus: schedule.status,
          toStatus: 'COMPLETED_TODAY',
          reason: result === 'CORRECT' ? 'ANSWER_CORRECT' : 'ANSWER_WRONG',
        },
      })
      await tx.reviewAttempt.update({
        where: { id: attemptId },
        data: { progressApplied: true, progressBefore: snapshot as unknown as Prisma.InputJsonValue },
      })
    })
    return true
  }

  /**
   * 作废一份作答（判定更正、题目本身有误、改判联动）。
   * 若它推进过进度：先回到判定前快照，再把该调度之后推进过进度的作答一并作废。
   */
  async invalidate(attemptId: string, reason: string): Promise<{ invalidated: string[] }> {
    const attempt = await this.prisma.reviewAttempt.findUnique({ where: { id: attemptId } })
    if (!attempt) return { invalidated: [] }
    if (attempt.status === 'INVALIDATED') return { invalidated: [] }

    const laterIds = attempt.scheduleId
      ? (
          await this.prisma.reviewAttempt.findMany({
            where: {
              scheduleId: attempt.scheduleId,
              progressApplied: true,
              status: { not: 'INVALIDATED' },
              id: { gt: attempt.id },
            },
            select: { id: true },
            orderBy: { id: 'asc' },
          })
        ).map((row) => row.id)
      : []

    const allIds = [attemptId, ...laterIds]
    await this.prisma.$transaction(async (tx) => {
      await tx.reviewAttempt.updateMany({
        where: { id: { in: allIds } },
        data: { status: 'INVALIDATED', invalidatedReason: reason, progressApplied: false },
      })
      // 只有推进过进度的才需要回滚，且只用最早那份快照：后续作答都是基于它算出来的。
      if (attempt.progressApplied && attempt.progressBefore) {
        await this.restore(tx, attempt.scheduleId!, attempt.progressBefore as unknown as ProgressSnapshot, reason)
      }
    })

    const knowledgePoint = (attempt.mainKnowledgePoint ?? null) as KnowledgePointView | null
    for (const id of allIds) {
      await this.publishInvalidated(id, attempt.scheduleId, attempt.childId, attempt.mistakeId, reason, knowledgePoint)
    }
    return { invalidated: allIds }
  }

  /**
   * 判定更正：回到判定前快照，再按更正后的结论重算。
   * 与 invalidate 的区别是「算完还想继续用它」，所以要留下更正记录并重新推进。
   */
  async correct(attemptId: string, result: Sm2Outcome): Promise<{ invalidated: string[] }> {
    const attempt = await this.prisma.reviewAttempt.findUnique({ where: { id: attemptId } })
    if (!attempt) return { invalidated: [] }
    if (!attempt.scheduleId) {
      // 举一反三练习不参与调度：更正只改自身结论，不涉及进度。
      await this.prisma.reviewAttempt.update({
        where: { id: attemptId },
        data: { result, progressApplied: false, invalidatedReason: 'CORRECTED_RESULT' },
      })
      return { invalidated: [] }
    }

    const applied = attempt.progressApplied
    const { invalidated } = await this.invalidateLater(attempt.scheduleId, attempt.id)
    await this.prisma.$transaction(async (tx) => {
      if (applied && attempt.progressBefore) {
        await this.restore(tx, attempt.scheduleId!, attempt.progressBefore as unknown as ProgressSnapshot, 'CORRECTED')
      }
      await tx.reviewAttempt.update({
        where: { id: attemptId },
        // 更正后这份作答重新变成「未推进」：下面按更正结论重算，避免回滚点错位。
        // Prisma 的 JSON 字段清空要用 DbNull，直接写 null 会被当成「不更新」
        data: { result, status: 'JUDGED', progressApplied: false, progressBefore: Prisma.DbNull },
      })
    })
    if (applied) {
      await this.applyJudgement(attemptId, result)
    }
    return { invalidated }
  }

  /** 只作废「这份之后」的作答，更正本身保留。 */
  private async invalidateLater(scheduleId: string, attemptId: string): Promise<{ invalidated: string[] }> {
    const rows = await this.prisma.reviewAttempt.findMany({
      where: { scheduleId, id: { gt: attemptId }, status: { not: 'INVALIDATED' } },
      select: { id: true, childId: true, mistakeId: true },
      orderBy: { id: 'asc' },
    })
    if (rows.length === 0) return { invalidated: [] }
    await this.prisma.reviewAttempt.updateMany({
      where: { id: { in: rows.map((row) => row.id) } },
      data: { status: 'INVALIDATED', invalidatedReason: 'SUPERSEDED_BY_CORRECTION' },
    })
    for (const row of rows) {
      await this.publishInvalidated(row.id, scheduleId, row.childId, row.mistakeId, 'SUPERSEDED_BY_CORRECTION')
    }
    return { invalidated: rows.map((row) => row.id) }
  }

  /** 按快照恢复调度：状态、进度、计划占位与下次复习日一起回退。 */
  private async restore(
    tx: Prisma.TransactionClient,
    scheduleId: string,
    snapshot: ProgressSnapshot,
    reason: string,
  ): Promise<void> {
    const current = await tx.reviewSchedule.findUnique({ where: { id: scheduleId } })
    if (!current) return
    await this.writeSchedule(tx, scheduleId, {
      status: snapshot.status,
      plannedDate: snapshot.plannedDate ? dateOnly(snapshot.plannedDate) : null,
      repetition: snapshot.repetition,
      easeFactor: snapshot.easeFactor,
      intervalDays: snapshot.intervalDays,
      nextReviewDate: dateOnly(snapshot.nextReviewDate),
      version: current.version + 1,
    })
    await tx.reviewScheduleTransition.create({
      data: {
        id: newId(),
        scheduleId,
        seq: await nextSeq(tx, scheduleId),
        fromStatus: current.status,
        toStatus: snapshot.status,
        reason: `ROLLBACK_${reason}`,
      },
    })
  }

  private async writeSchedule(
    tx: Prisma.TransactionClient,
    scheduleId: string,
    data: {
      status: string
      plannedDate: Date | null
      repetition: number
      easeFactor: number
      intervalDays: number
      nextReviewDate: Date
      version: number
    },
  ): Promise<void> {
    await tx.reviewSchedule.update({ where: { id: scheduleId }, data })
  }

  private async publishInvalidated(
    attemptId: string,
    scheduleId: string | null,
    childId: string,
    mistakeId: string,
    reason: string,
    knowledgePoint: KnowledgePointView | null = null,
  ): Promise<void> {
    await this.bus.publish(
      makeEnvelope({
        eventType: EVENT_TYPES.reviewAttemptInvalidated,
        actor: { type: 'SCHEDULER', id: 'review-correction' },
        traceId: newId(),
        childId,
        payload: {
          attemptId,
          scheduleId: scheduleId ?? '',
          childId,
          mistakeId,
          knowledgePoint,
          // 契约只有两种原因：题目本身无效与「其余（更正/被后续更正取代）」
          reason: reason === 'GENERATION_INVALID' ? 'GENERATION_INVALID' : 'CORRECTED',
        },
      }),
    )
  }
}

function toSm2State(row: { repetition: number; easeFactor: number; intervalDays: number }): Sm2State {
  return { repetition: row.repetition, easeFactor: row.easeFactor, intervalDays: row.intervalDays }
}

function snapshotOf(row: {
  repetition: number
  easeFactor: number
  intervalDays: number
  nextReviewDate: Date
  status: string
  plannedDate: Date | null
}): ProgressSnapshot {
  return {
    repetition: row.repetition,
    easeFactor: row.easeFactor,
    intervalDays: row.intervalDays,
    nextReviewDate: row.nextReviewDate.toISOString().slice(0, 10),
    status: row.status,
    plannedDate: row.plannedDate?.toISOString().slice(0, 10) ?? null,
  }
}

async function nextSeq(tx: Prisma.TransactionClient, scheduleId: string): Promise<number> {
  const last = await tx.reviewScheduleTransition.findFirst({
    where: { scheduleId },
    orderBy: { seq: 'desc' },
    select: { seq: true },
  })
  return (last?.seq ?? 0) + 1
}
