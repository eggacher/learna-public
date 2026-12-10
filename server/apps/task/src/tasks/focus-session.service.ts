/**
 * 专注会话生命周期：开始、暂停、继续、结束。
 * 与设备占用同事务、共锁任务行；切后台/锁屏的自动暂停与继续不发事件，
 * 时长在收口时按迁移日志统一结算（DDD §4.2）。
 */
import { Inject, Injectable } from '@nestjs/common'
import type { FocusSessionView } from '@learna/contracts'
import { EVENT_BUS, EventBus } from '@server/bus'
import { ProblemError, newId } from '@server/http'
import { PrismaService } from '../prisma/prisma.module'
import type { Prisma } from '../generated/client'
import { clampMoment } from './focus-duration'
import {
  focusSessionFinishedEvent,
  focusSessionPausedForHelpEvent,
  focusSessionStartedEvent,
  type FocusActor,
} from './focus-events'
import { findActiveSession, settleSessionInTransaction, type SettledSession } from './focus-session-settlement'
import {
  recordTransition,
  requireSessionDevice,
  requireSessionInTransaction,
  requireTransitionSlot,
  toFocusSessionView,
} from './focus-session-support'
import { validateDeviceId, validateOccurredAt, validatePauseReason, validateSeq } from './focus-validation'
import { requireStartableTask, requireTaskForChild } from './task-access'
import {
  isOccupancyActive,
  lockTaskRow,
  refreshOccupancy,
  releaseOccupancyForDevice,
  takeOccupancy,
} from './task-occupancy-lease'

/** 会话的第一条迁移固定用 1，后续 seq 由客户端接续分配。 */
const START_SEQ = 1

@Injectable()
export class FocusSessionService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(EVENT_BUS) private readonly bus: EventBus,
  ) {}

  async start(childId: string, taskId: string, body: { deviceId?: unknown; plannedMinutes?: unknown }, actor: FocusActor) {
    const deviceId = validateDeviceId(body?.deviceId)
    const plannedMinutes = body?.plannedMinutes
    if (plannedMinutes !== undefined && (typeof plannedMinutes !== 'number' || !Number.isInteger(plannedMinutes) || plannedMinutes < 1 || plannedMinutes > 240)) {
      throw new ProblemError(400, 'TASK_FOCUS_DURATION_INVALID', '专注时长须为 1 至 240 分钟的整数')
    }
    const outcome = await this.prisma.$transaction(async (tx) => {
      await lockTaskRow(tx, taskId)
      await requireStartableTask(tx, childId, taskId)
      const now = new Date()
      const occupancy = await tx.taskOccupancy.findUnique({ where: { taskId } })
      if (occupancy && occupancy.deviceId !== deviceId && isOccupancyActive(occupancy, now)) {
        throw new ProblemError(409, 'TASK_OCCUPIED', '任务正在另一台设备使用', { deviceId: occupancy.deviceId })
      }
      const active = await findActiveSession(tx, taskId)
      // 本设备已有活跃会话且占用有效：幂等返回并续期，App 被杀后重开可续上同一场。
      if (active && active.deviceId === deviceId && isOccupancyActive(occupancy, now)) {
        const renewed = await refreshOccupancy(tx, taskId, now)
        const refreshed = await requireSessionInTransaction(tx, taskId, active.id)
        return { view: toFocusSessionView(refreshed, now), leaseId: renewed.leaseId, settled: null, started: false }
      }
      // 旧会话的占用已过期或不存在：先结算收口，已专注的时长照常进历史，再开新会话。
      const settled = active ? await settleSessionInTransaction(tx, active.id, now) : null
      const lease = await takeOccupancy(tx, taskId, deviceId, now)
      const created = await tx.focusSession.create({
        data: {
          id: newId(),
          taskId,
          childId,
          deviceId,
          state: 'RUNNING',
          startedAt: now,
          plannedMinutes: plannedMinutes ?? null,
          transitions: { create: { id: newId(), seq: START_SEQ, action: 'STARTED', occurredAt: now } },
        },
        include: { transitions: true },
      })
      return { view: toFocusSessionView(created, now), leaseId: lease.leaseId, settled, started: true }
    })
    if (outcome.settled) {
      await this.bus.publish(focusSessionFinishedEvent(outcome.settled, actor))
    }
    if (outcome.started) {
      await this.bus.publish(
        focusSessionStartedEvent({
          sessionId: outcome.view.sessionId,
          childId,
          taskId,
          ...actor,
        }),
      )
    }
    return { ...outcome.view, leaseId: outcome.leaseId }
  }

  async pause(childId: string, taskId: string, sessionId: string, body: Record<string, unknown>, actor: FocusActor) {
    const reason = validatePauseReason(body?.reason)
    const seq = validateSeq(body?.seq)
    const reportedAt = validateOccurredAt(body?.occurredAt)
    const requestedDevice = body?.deviceId === undefined ? undefined : validateDeviceId(body.deviceId)
    const outcome = await this.prisma.$transaction(async (tx) => {
      await lockTaskRow(tx, taskId)
      await requireTaskForChild(tx, childId, taskId)
      const session = await requireSessionInTransaction(tx, taskId, sessionId)
      requireSessionDevice(session.deviceId, requestedDevice)
      if (session.state === 'FINISHED') {
        throw new ProblemError(409, 'TASK_SESSION_STATE_INVALID', '专注会话已结束')
      }
      const now = new Date()
      const occurredAt = clampMoment(reportedAt ?? now, session.startedAt, now)
      const duplicated = await requireTransitionSlot(tx, sessionId, seq, 'PAUSED')
      // 已暂停时重复上报按幂等处理并保留首个原因：连续插入暂停会把区间切碎。
      if (!duplicated && session.state === 'RUNNING') {
        await recordTransition(tx, { sessionId, seq, action: 'PAUSED', reason, occurredAt })
        await tx.focusSession.update({
          where: { id: sessionId },
          data: { state: reason === 'HELP' ? 'PAUSED_FOR_HELP' : 'PAUSED' },
        })
      }
      const current = await requireSessionInTransaction(tx, taskId, sessionId)
      return {
        view: toFocusSessionView(current, now),
        pausedForHelp: !duplicated && session.state === 'RUNNING' && reason === 'HELP',
      }
    })
    if (outcome.pausedForHelp) {
      await this.bus.publish(
        focusSessionPausedForHelpEvent({ sessionId, childId, taskId, ...actor }),
      )
    }
    return outcome.view
  }

  async resume(childId: string, taskId: string, sessionId: string, body: Record<string, unknown>, _actor: FocusActor) {
    const seq = validateSeq(body?.seq)
    const reportedAt = validateOccurredAt(body?.occurredAt)
    const requestedDevice = body?.deviceId === undefined ? undefined : validateDeviceId(body.deviceId)
    return this.prisma.$transaction(async (tx) => {
      await lockTaskRow(tx, taskId)
      await requireTaskForChild(tx, childId, taskId)
      const session = await requireSessionInTransaction(tx, taskId, sessionId)
      requireSessionDevice(session.deviceId, requestedDevice)
      if (session.state === 'FINISHED') {
        throw new ProblemError(409, 'TASK_SESSION_STATE_INVALID', '专注会话已结束')
      }
      const now = new Date()
      const occurredAt = clampMoment(reportedAt ?? now, session.startedAt, now)
      const duplicated = await requireTransitionSlot(tx, sessionId, seq, 'RESUMED')
      if (!duplicated && session.state !== 'RUNNING') {
        await this.restoreOccupancy(tx, taskId, session.deviceId, now)
        await recordTransition(tx, { sessionId, seq, action: 'RESUMED', occurredAt })
        await tx.focusSession.update({ where: { id: sessionId }, data: { state: 'RUNNING' } })
      }
      const current = await requireSessionInTransaction(tx, taskId, sessionId)
      return toFocusSessionView(current, now)
    })
  }

  async finish(childId: string, taskId: string, sessionId: string, body: Record<string, unknown>, actor: FocusActor) {
    const seq = validateSeq(body?.seq)
    const reportedAt = validateOccurredAt(body?.occurredAt)
    const requestedDevice = body?.deviceId === undefined ? undefined : validateDeviceId(body.deviceId)
    const outcome = await this.prisma.$transaction(async (tx) => {
      await lockTaskRow(tx, taskId)
      await requireTaskForChild(tx, childId, taskId)
      const session = await requireSessionInTransaction(tx, taskId, sessionId)
      requireSessionDevice(session.deviceId, requestedDevice)
      const now = new Date()
      if (session.state === 'FINISHED') {
        return { view: toFocusSessionView(session, now), settled: null }
      }
      await requireTransitionSlot(tx, sessionId, seq, 'FINISHED')
      const occurredAt = clampMoment(reportedAt ?? now, session.startedAt, now)
      await recordTransition(tx, { sessionId, seq, action: 'FINISHED', occurredAt })
      const settled = await settleSessionInTransaction(tx, sessionId, occurredAt)
      // 只释放本设备的租约：会话期间若有他设备接管，不能误删新租约。
      await releaseOccupancyForDevice(tx, taskId, session.deviceId)
      const current = await requireSessionInTransaction(tx, taskId, sessionId)
      return { view: toFocusSessionView(current, now), settled }
    })
    if (outcome.settled) {
      await this.bus.publish(focusSessionFinishedEvent(outcome.settled, actor))
    }
    return outcome.view
  }

  /**
   * 完成或移除任务时联动收口活跃会话。
   * 事件由调用方在事务提交后发布，避免提交失败却已广播（D3）。
   * 只负责会话；占用释放由任务变更方显式调用，即使无会话也要释放。
   */
  async settleActiveSession(
    tx: Prisma.TransactionClient,
    taskId: string,
    at: Date,
  ): Promise<SettledSession | null> {
    const active = await findActiveSession(tx, taskId)
    if (!active) {
      return null
    }
    return settleSessionInTransaction(tx, active.id, at)
  }

  /** 继续时恢复占用：同设备只续期，占用已被接管则拒绝，避免两设备同时计时。 */
  private async restoreOccupancy(
    tx: Prisma.TransactionClient,
    taskId: string,
    sessionDeviceId: string,
    now: Date,
  ): Promise<void> {
    const occupancy = await tx.taskOccupancy.findUnique({ where: { taskId } })
    if (occupancy && occupancy.deviceId !== sessionDeviceId && isOccupancyActive(occupancy, now)) {
      throw new ProblemError(409, 'TASK_OCCUPIED', '任务正在另一台设备使用', { deviceId: occupancy.deviceId })
    }
    if (occupancy && occupancy.deviceId === sessionDeviceId) {
      await refreshOccupancy(tx, taskId, now)
      return
    }
    await takeOccupancy(tx, taskId, sessionDeviceId, now)
  }
}
