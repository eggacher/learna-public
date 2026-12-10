/**
 * 领域事件信封（技术决策 D6）。
 * 本包是纯类型包：只放类型与契约常量，不放运行时逻辑（D8）。
 */

/** 事件发起者，对应 DDD §1.4 的三个执行者 + 家长侧操作 */
export type ActorType = 'CHILD' | 'PARENT' | 'SCHEDULER'

export interface EventActor {
  type: ActorType
  id: string
}

/** 事件信封：跨服务传输的唯一载体 */
export interface EventEnvelope<P = Record<string, unknown>> {
  /** ULID；消费方幂等去重的依据 */
  eventId: string
  /** 命名 {context}.{kebab-case-event}.v{schemaVersion}，同时作为 MQ routing key */
  eventType: string
  /** ISO 8601 UTC */
  occurredAt: string
  /** 含孩子数据的事件必带，消费方以此做隔离校验 */
  childId?: string
  actor: EventActor
  traceId: string
  payload: P
}
