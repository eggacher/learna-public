/** 验证 MQ、cron 和 LLM 公共链路实际递增指标。 */
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const { RabbitEventBus } = require('@server/bus')
const { Scheduler } = require('@server/scheduler')
const { saveObservation } = require('@server/llm')
const { renderMetrics } = require('@server/metrics')

describe('S21 异步链路指标', () => {
  it('MQ 成功和失败分别计数且保持确认语义', async () => {
    const bus = new RabbitEventBus('amqp://unused')
    const results = []
    const channel = { ack: () => results.push('ack'), nack: () => results.push('nack') }
    const message = { content: Buffer.from(JSON.stringify({ eventId: 'event', eventType: 'test.event.v1' })) }
    await bus.handleMessage(message, channel, {}, async () => {})
    await bus.handleMessage(message, channel, {}, async () => { throw new Error('测试失败') })
    expect(results).toEqual(['ack', 'nack'])
    const text = await renderMetrics()
    expect(text).toContain('learna_mq_consumed_total{status="ok"} 1')
    expect(text).toContain('learna_mq_consumed_total{status="error"} 1')
  })

  it('真实 cron 成功后计数', async () => {
    const scheduler = new Scheduler()
    try {
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('调度未触发')), 4000)
        scheduler.register({ name: 'metrics-test', cronTime: '* * * * * *', handler: () => {
          clearTimeout(timeout)
          // 计数在 handler 返回后执行。
          setTimeout(resolve, 10)
        } })
      })
      expect(await renderMetrics()).toContain('learna_cron_runs_total{job="metrics-test",status="ok"} 1')
    } finally {
      scheduler.shutdown()
    }
  }, 6000)

  it('LLM 降级和流式取消区分计数，不包含正文', async () => {
    const base = { purpose: 'classify', provider: 'fake', model: 'fake', requestPayload: { text: 'private-content' }, latencyMs: 1 }
    await saveObservation({ ...base, status: 'FALLBACK' })
    await saveObservation({ ...base, status: 'ERROR', errorSummary: 'STREAM_CANCELLED' })
    const text = await renderMetrics()
    expect(text).toContain('learna_llm_calls_total{provider="fake",purpose="classify",status="FALLBACK"} 1')
    expect(text).toContain('learna_llm_calls_total{provider="fake",purpose="classify",status="CANCELLED"} 1')
    expect(text).not.toContain('private-content')
  })
})
