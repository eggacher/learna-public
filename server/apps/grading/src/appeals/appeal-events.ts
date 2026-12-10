/** 三个申诉相关事件：提交、复核结束、改判正确（下游要据此撤销）。 */
import type { EventEnvelope } from '@learna/contracts'
import { EVENT_TYPES } from '@learna/contracts'
import { makeEnvelope } from '@server/bus'

const actorOf = (childId: string) => ({ type: 'CHILD' as const, id: childId })

export function appealSubmittedEvent(input: {
  childId: string
  reportId: string
  frameId: string
  appealId: string
  revision: number
  traceId: string
}): EventEnvelope<Record<string, unknown>> {
  return makeEnvelope({
    eventType: EVENT_TYPES.gradingAppealSubmitted,
    childId: input.childId,
    actor: actorOf(input.childId),
    traceId: input.traceId,
    payload: {
      reportId: input.reportId,
      childId: input.childId,
      frameId: input.frameId,
      appealId: input.appealId,
      revision: input.revision,
    },
  })
}

export function appealResolvedEvent(input: {
  childId: string
  reportId: string
  frameId: string
  appealId: string
  previousResult: string
  newResult: string
  revision: number
  traceId: string
}): EventEnvelope<Record<string, unknown>> {
  return makeEnvelope({
    eventType: EVENT_TYPES.gradingAppealResolved,
    childId: input.childId,
    actor: actorOf(input.childId),
    traceId: input.traceId,
    payload: {
      reportId: input.reportId,
      childId: input.childId,
      frameId: input.frameId,
      appealId: input.appealId,
      previousResult: input.previousResult,
      newResult: input.newResult,
      revision: input.revision,
    },
  })
}

/** 只在「错 → 对」时发：下游要按原题来源把已入库的错题移出。 */
export function gradingOverturnedEvent(input: {
  childId: string
  reportId: string
  frameId: string
  appealId: string
  revision: number
  traceId: string
}): EventEnvelope<Record<string, unknown>> {
  return makeEnvelope({
    eventType: EVENT_TYPES.gradingOverturned,
    childId: input.childId,
    actor: actorOf(input.childId),
    traceId: input.traceId,
    payload: {
      reportId: input.reportId,
      childId: input.childId,
      frameId: input.frameId,
      appealId: input.appealId,
      revision: input.revision,
    },
  })
}
