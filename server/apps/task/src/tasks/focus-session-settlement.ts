/**
 * 会话收口：按迁移日志结算时长并写回。
 * 手动结束、完成/移除联动、跨日强制收口共用同一函数，保证口径唯一。
 */
import type { Prisma } from '../generated/client'
import { ProblemError, newId } from '@server/http'
import { settleFocusDurations } from './focus-duration'

export interface SettledSession {
  sessionId: string
  childId: string
  taskId: string
  focusDurationSec: number
  helpDurationSec: number
}

export async function findActiveSession(tx: Prisma.TransactionClient, taskId: string) {
  return tx.focusSession.findFirst({
    where: { taskId, state: { not: 'FINISHED' } },
    include: { transitions: true },
    orderBy: { startedAt: 'desc' },
  })
}

/**
 * 收口指定会话；已收口的会话直接返回既有结算值，便于重复调用幂等。
 * 日志缺少 FINISHED 时补写一条（seq 取当前最大值 +1），让日志与状态自洽。
 */
export async function settleSessionInTransaction(
  tx: Prisma.TransactionClient,
  sessionId: string,
  at: Date,
): Promise<SettledSession> {
  const session = await tx.focusSession.findUnique({
    where: { id: sessionId },
    include: { transitions: true },
  })
  if (!session) {
    throw new ProblemError(404, 'TASK_SESSION_NOT_FOUND', '专注会话不存在')
  }
  if (session.state === 'FINISHED') {
    return {
      sessionId: session.id,
      childId: session.childId,
      taskId: session.taskId,
      focusDurationSec: session.focusDurationSec ?? 0,
      helpDurationSec: session.helpDurationSec ?? 0,
    }
  }

  const finishedAt = at.getTime() < session.startedAt.getTime() ? session.startedAt : at
  const durations = settleFocusDurations(session.transitions, session.startedAt, finishedAt)
  const hasFinishTransition = session.transitions.some((transition) => transition.action === 'FINISHED')
  if (!hasFinishTransition) {
    const maxSeq = session.transitions.reduce((max, transition) => Math.max(max, transition.seq), 0)
    await tx.focusSessionTransition.create({
      data: {
        id: newId(),
        sessionId: session.id,
        seq: maxSeq + 1,
        action: 'FINISHED',
        occurredAt: finishedAt,
      },
    })
  }
  await tx.focusSession.update({
    where: { id: session.id },
    data: {
      state: 'FINISHED',
      finishedAt,
      focusDurationSec: durations.focusDurationSec,
      helpDurationSec: durations.helpDurationSec,
    },
  })
  return {
    sessionId: session.id,
    childId: session.childId,
    taskId: session.taskId,
    focusDurationSec: durations.focusDurationSec,
    helpDurationSec: durations.helpDurationSec,
  }
}
