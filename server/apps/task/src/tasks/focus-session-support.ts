/** 专注会话的事务内共用动作：读取校验、幂等判定、迁移写入与对外视图映射。 */
import type { FocusSessionView } from '@learna/contracts'
import { ProblemError, newId } from '@server/http'
import type { Prisma } from '../generated/client'
import { settleFocusDurations } from './focus-duration'

export type SessionWithTransitions = Prisma.FocusSessionGetPayload<{ include: { transitions: true } }>

export async function requireSessionInTransaction(
  tx: Prisma.TransactionClient,
  taskId: string,
  sessionId: string,
): Promise<SessionWithTransitions> {
  const session = await tx.focusSession.findUnique({
    where: { id: sessionId },
    include: { transitions: true },
  })
  if (!session || session.taskId !== taskId) {
    throw new ProblemError(404, 'TASK_SESSION_NOT_FOUND', '专注会话不存在')
  }
  return session
}

/** 会话归属设备：带着别的 deviceId 操作他人会话按越权处理。 */
export function requireSessionDevice(sessionDeviceId: string, requestedDeviceId: string | undefined): void {
  if (requestedDeviceId !== undefined && requestedDeviceId !== sessionDeviceId) {
    throw new ProblemError(403, 'TASK_NOT_OWNED', '这条专注会话属于其他设备')
  }
}

/**
 * 同 seq 已存在时：同动作视为客户端重试（幂等），异动作说明客户端状态错乱，返回冲突。
 */
export async function requireTransitionSlot(
  tx: Prisma.TransactionClient,
  sessionId: string,
  seq: number,
  expectedAction: string,
): Promise<boolean> {
  const existing = await tx.focusSessionTransition.findUnique({
    where: { sessionId_seq: { sessionId, seq } },
  })
  if (!existing) {
    return false
  }
  if (existing.action !== expectedAction) {
    throw new ProblemError(409, 'TASK_SESSION_SEQ_CONFLICT', '迁移序号已被其他动作占用')
  }
  return true
}

export async function recordTransition(
  tx: Prisma.TransactionClient,
  input: { sessionId: string; seq: number; action: string; reason?: string | null; occurredAt: Date },
): Promise<void> {
  await tx.focusSessionTransition.create({
    data: {
      id: newId(),
      sessionId: input.sessionId,
      seq: input.seq,
      action: input.action,
      reason: input.reason ?? null,
      occurredAt: input.occurredAt,
    },
  })
}

/** 进行中的会话按日志现算时长：App 被杀后重开时也要能显示已专注多久。 */
export function toFocusSessionView(session: SessionWithTransitions, now: Date): FocusSessionView {
  const durations =
    session.state === 'FINISHED'
      ? {
          focusDurationSec: session.focusDurationSec ?? 0,
          helpDurationSec: session.helpDurationSec ?? 0,
        }
      : settleFocusDurations(session.transitions, session.startedAt, session.finishedAt ?? now)
  return {
    sessionId: session.id,
    taskId: session.taskId,
    childId: session.childId,
    deviceId: session.deviceId,
    state: session.state as FocusSessionView['state'],
    startedAt: session.startedAt.toISOString(),
    finishedAt: session.finishedAt?.toISOString() ?? null,
    plannedMinutes: session.plannedMinutes,
    focusDurationSec: durations.focusDurationSec,
    helpDurationSec: durations.helpDurationSec,
  }
}
