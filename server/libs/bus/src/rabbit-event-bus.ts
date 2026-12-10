/**
 * RabbitMQ 适配器（技术决策 D3）：
 * - topic exchange learna.events，routing key = eventType（D6）
 * - publisher confirm；manual ack；消费失败不重回队列 → 死信（DLX）
 * - 发布时机由调用方保证：领域事务提交成功后再 publish
 */
import amqp from 'amqplib'
import { runWithLogContext } from '@server/log'
import { recordMessage } from '@server/metrics'
import { reportMqError } from '@server/error-tracking'
import type { ConfirmChannel, Channel, ConsumeMessage } from 'amqplib'
import type { EventEnvelope } from '@learna/contracts'
import type { EventBus, EventHandler, SubscribeOptions } from './port'

export const EXCHANGE = 'learna.events'
export const DLX_EXCHANGE = 'learna.events.dlx'
export const DEAD_QUEUE = 'learna.events.dead'

const RETRY_DELAY_MS = 3000

export class RabbitEventBus implements EventBus {
  private conn: amqp.ChannelModel | null = null
  private confirmCh: ConfirmChannel | null = null
  private readonly subscribeChannels = new Set<Channel>()

  constructor(
    private readonly url: string,
    private readonly log: (msg: string, err?: unknown) => void = () => {},
  ) {}

  async publish(envelope: EventEnvelope): Promise<void> {
    const ch = await this.ensureConfirmChannel()
    const body = Buffer.from(JSON.stringify(envelope))
    await new Promise<void>((resolve, reject) => {
      ch.publish(EXCHANGE, envelope.eventType, body, { contentType: 'application/json', persistent: true, messageId: envelope.eventId }, (err) => (err ? reject(err) : resolve()))
    })
  }

  async subscribe(serviceName: string, options: SubscribeOptions, handler: EventHandler): Promise<void> {
    const queue = `${serviceName}.events`
    const ch = await this.retrying(async () => {
      const conn = await this.ensureConnection()
      const ch = await conn.createChannel()
      await this.declareTopology(ch, queue, options.bindingKeys)
      return ch
    }, `subscribe ${queue}`)
    this.subscribeChannels.add(ch)
    await ch.prefetch(10)
    await ch.consume(queue, (msg: ConsumeMessage | null) => void this.handleMessage(msg, ch, options, handler))
    this.log(`[bus] subscribed ${queue} <- ${options.bindingKeys.join(', ')}`)
  }

  async close(): Promise<void> {
    this.confirmCh = null
    this.subscribeChannels.clear()
    await this.conn?.close()
    this.conn = null
  }

  // ---- internals ----

  private async handleMessage(msg: ConsumeMessage | null, ch: Channel, options: SubscribeOptions, handler: EventHandler): Promise<void> {
    if (!msg) return
    const started = process.hrtime.bigint()
    const recordOutcome = (status: 'ok' | 'error' | 'duplicate' | 'invalid'): void => {
      recordMessage(status, Number(process.hrtime.bigint() - started) / 1e9)
    }
    let envelope: EventEnvelope
    try {
      envelope = JSON.parse(msg.content.toString()) as EventEnvelope
    } catch {
      ch.nack(msg, false, false) // 无法解析 → 直接死信
      recordOutcome('invalid')
      return
    }
    await runWithLogContext({ traceId: envelope.traceId, eventId: envelope.eventId, eventType: envelope.eventType }, async () => {
      try {
        if (options.dedupStore && (await options.dedupStore.seen(envelope.eventId))) {
          ch.ack(msg)
          recordOutcome('duplicate')
          return
        }
        await handler(envelope)
        if (options.dedupStore) await options.dedupStore.markConsumed(envelope.eventId, envelope)
        ch.ack(msg)
        recordOutcome('ok')
      } catch (err) {
        this.log(`[bus] handler failed for ${envelope.eventType}(${envelope.eventId})`, err)
        reportMqError(envelope.eventType)
        ch.nack(msg, false, false) // 不重回队列 → 死信，人工排查后重放
        recordOutcome('error')
      }
    })
  }

  private async declareTopology(ch: Channel, queue: string, bindingKeys: string[]): Promise<void> {
    await ch.assertExchange(EXCHANGE, 'topic', { durable: true })
    await ch.assertExchange(DLX_EXCHANGE, 'fanout', { durable: true })
    await ch.assertQueue(DEAD_QUEUE, { durable: true })
    await ch.bindQueue(DEAD_QUEUE, DLX_EXCHANGE, '#')
    await ch.assertQueue(queue, { durable: true, arguments: { 'x-dead-letter-exchange': DLX_EXCHANGE } })
    for (const key of bindingKeys) await ch.bindQueue(queue, EXCHANGE, key)
  }

  private async ensureConnection(): Promise<amqp.ChannelModel> {
    if (this.conn) return this.conn
    const conn = await this.retrying(() => amqp.connect(this.url), 'connect')
    conn.on('error', (err) => this.log('[bus] connection error', err))
    conn.on('close', () => {
      this.conn = null
      this.confirmCh = null
      this.subscribeChannels.clear()
      this.log('[bus] connection closed, will retry on next use')
    })
    this.conn = conn
    return conn
  }

  private async ensureConfirmChannel(): Promise<ConfirmChannel> {
    if (this.confirmCh) return this.confirmCh
    const ch = await this.retrying(async () => {
      const conn = await this.ensureConnection()
      const ch = await conn.createConfirmChannel()
      await ch.assertExchange(EXCHANGE, 'topic', { durable: true })
      return ch
    }, 'publish channel')
    ch.on('close', () => (this.confirmCh = null))
    this.confirmCh = ch
    return ch
  }

  private async retrying<T>(fn: () => Promise<T>, what: string): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await fn()
      } catch (err) {
        this.log(`[bus] ${what} failed (attempt ${attempt}), retrying in ${RETRY_DELAY_MS}ms`, err)
        await new Promise((r) => setTimeout(r, RETRY_DELAY_MS))
      }
    }
  }
}
