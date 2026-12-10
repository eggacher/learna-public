/** 信封工厂（运行时，故放 bus 而非纯类型包 contracts） */
import type { EventActor, EventEnvelope } from '@learna/contracts'
import { ulid } from 'ulid'

export interface MakeEnvelopeInput<P extends Record<string, unknown>> {
  eventType: string
  actor: EventActor
  traceId: string
  payload: P
  childId?: string
}

export function makeEnvelope<P extends Record<string, unknown>>(input: MakeEnvelopeInput<P>): EventEnvelope<P> {
  return {
    eventId: ulid(),
    eventType: input.eventType,
    occurredAt: new Date().toISOString(),
    childId: input.childId,
    actor: input.actor,
    traceId: input.traceId,
    payload: input.payload,
  }
}
