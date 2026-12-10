/**
 * EventBus 端口（技术决策 D3）：领域层只依赖这里的接口，
 * RabbitMQ 只是当前适配器，换 RocketMQ 时领域代码零改动。
 */
import type { EventEnvelope } from '@learna/contracts'

export type EventHandler = (envelope: EventEnvelope) => Promise<void> | void

/** 消费方幂等去重存储（D6：至少一次投递 → 按 eventId 去重），由各服务用自己的库实现 */
export interface DedupStore {
  seen(eventId: string): Promise<boolean>
  /** 传入信封是为了让消费方能顺手落下 eventType/childId，便于排查「为什么这条被跳过」 */
  markConsumed(eventId: string, envelope?: EventEnvelope): Promise<void>
}

export interface SubscribeOptions {
  /** topic binding keys，如 ['task.#'] */
  bindingKeys: string[]
  /** 提供则自动按 eventId 去重（先查后处理，处理成功后标记） */
  dedupStore?: DedupStore
}

export interface EventBus {
  publish(envelope: EventEnvelope): Promise<void>
  subscribe(serviceName: string, options: SubscribeOptions, handler: EventHandler): Promise<void>
}

/** Nest 注入令牌 */
export const EVENT_BUS = Symbol('EVENT_BUS')
