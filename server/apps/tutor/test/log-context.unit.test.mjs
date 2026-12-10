/** 验证公共 MQ 和真实调度回调不会丢失或串用日志上下文。 */
import { describe, expect, it } from 'vitest'
import { RabbitEventBus } from '@server/bus'
import { createRequire } from 'node:module'

// 公共库编译为 CommonJS；使用同一 Node 模块缓存才能验证同一个 ALS 实例。
const { logContext } = createRequire(import.meta.url)('@server/log')
import { Scheduler } from '@server/scheduler'

describe('S20 异步日志上下文', () => {
  it('并发事件各自继承信封 traceId，完成后确认消息', async () => {
    const bus = new RabbitEventBus('amqp://unused')
    const acknowledged = []
    const channel = { ack: message => acknowledged.push(message), nack: () => { throw new Error('不应拒收') } }
    const seen = []
    const deliver = (traceId, eventId) => bus.handleMessage(
      { content: Buffer.from(JSON.stringify({ traceId, eventId, eventType: 'test.event.v1' })) }, channel, {}, async () => {
        await new Promise(resolve => setTimeout(resolve, 5))
        seen.push({ ...logContext() })
      },
    )
    await Promise.all([deliver('trace-a', 'event-a'), deliver('trace-b', 'event-b')])
    expect(seen).toEqual(expect.arrayContaining([
      { traceId: 'trace-a', eventId: 'event-a', eventType: 'test.event.v1' },
      { traceId: 'trace-b', eventId: 'event-b', eventType: 'test.event.v1' },
    ]))
    expect(acknowledged).toHaveLength(2)
    expect(logContext()).toBeUndefined()
  })

  it('真实 cron 执行时携带任务标识', async () => {
    const scheduler = new Scheduler()
    try {
      const traceId = await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('调度未触发')), 4000)
        scheduler.register({ name: 's20-test', cronTime: '* * * * * *', handler: () => {
          clearTimeout(timeout)
          resolve(logContext()?.traceId)
        } })
      })
      expect(traceId).toBe('cron-s20-test')
    } finally {
      scheduler.shutdown()
    }
  }, 6000)
})
