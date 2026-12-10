/** 专注事件信封构造：会话服务与任务完成/移除共用同一份 payload 形状。 */
import { EVENT_TYPES } from '@learna/contracts'
import { makeEnvelope } from '@server/bus'
import type { SettledSession } from './focus-session-settlement'

export interface FocusActor {
  parentId: string
  traceId: string
  /** 跨日收口由调度器发起，其余来自家长侧操作。 */
  actorType?: 'PARENT' | 'SCHEDULER'
}

function envelopeBase(actor: FocusActor) {
  return {
    actor: { type: actor.actorType ?? ('PARENT' as const), id: actor.parentId },
    traceId: actor.traceId,
  }
}

export function focusSessionStartedEvent(input: { sessionId: string; childId: string; taskId: string } & FocusActor) {
  return makeEnvelope({
    eventType: EVENT_TYPES.taskFocusSessionStarted,
    childId: input.childId,
    ...envelopeBase(input),
    payload: { sessionId: input.sessionId, childId: input.childId, taskId: input.taskId },
  })
}

export function focusSessionPausedForHelpEvent(input: { sessionId: string; childId: string; taskId: string } & FocusActor) {
  return makeEnvelope({
    eventType: EVENT_TYPES.taskFocusSessionPausedForHelp,
    childId: input.childId,
    ...envelopeBase(input),
    payload: { sessionId: input.sessionId, childId: input.childId, taskId: input.taskId },
  })
}

/** 收口事件是 S7 学情投影「专注用时」的唯一来源（PRD 6.4：不含求助用时）。 */
export function focusSessionFinishedEvent(settled: SettledSession, actor: FocusActor) {
  return makeEnvelope({
    eventType: EVENT_TYPES.taskFocusSessionFinished,
    childId: settled.childId,
    ...envelopeBase(actor),
    payload: {
      sessionId: settled.sessionId,
      childId: settled.childId,
      taskId: settled.taskId,
      focusDurationSec: settled.focusDurationSec,
      helpDurationSec: settled.helpDurationSec,
    },
  })
}
