/** 隔离门禁 vhost 中验证真实 MQ 死信、cron 与 LLM 旁路。 */
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const { RabbitEventBus } = require('@server/bus')
const { Scheduler } = require('@server/scheduler')
const { observeCall } = require('@server/llm')
const amqp = require('../../../libs/bus/node_modules/amqplib')
const { initErrorTracking, flushQueue } = require('../../../libs/error-tracking/dist')

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

function createFailureReceiver(failure) {
  return createServer((request, response) => {
    request.resume()
    if (failure === 'timeout') {
      return
    }
    if (failure === 'disconnect') {
      request.socket.destroy()
      return
    }
    response.writeHead(Number(failure))
    response.end()
  })
}

function enableReceiver(receiver, key) {
  process.env.ERROR_TRACKING_URL = `http://127.0.0.1:${receiver.address().port}/api/1/envelope/`
  process.env.ERROR_TRACKING_KEY = key.repeat(32)
  process.env.ERROR_TRACKING_ENV = 'gate'
  initErrorTracking('tutor')
}

function disableReceiver() {
  delete process.env.ERROR_TRACKING_URL
  delete process.env.ERROR_TRACKING_KEY
  delete process.env.ERROR_TRACKING_ENV
  initErrorTracking('tutor')
}

describe('S22 错误追踪真实异步链路', () => {
  for (const failure of ['429', '500', 'timeout', 'disconnect']) {
    it(`接收器 ${failure} 时 handler 仍进入死信而不重回队列`, async () => {
      const url = process.env.RABBITMQ_URL
      if (!url || !url.endsWith('/learna-gate')) {
        throw new Error('必须使用隔离门禁 vhost')
      }
      const receiver = createFailureReceiver(failure)
      await new Promise((resolve) => receiver.listen(0, '127.0.0.1', resolve))
      const connection = await amqp.connect(url)
      const channel = await connection.createChannel()
      const deadQueue = await channel.assertQueue('', { exclusive: true, autoDelete: true })
      const name = `s22-${randomUUID()}`
      const bus = new RabbitEventBus(url)
      try {
        enableReceiver(receiver, 'a')
        let calls = 0
        await bus.subscribe(name, { bindingKeys: ['s22.isolated'] }, async () => {
          calls += 1
          throw new Error('PRIVATE_MQ_MARKER')
        })
        await channel.bindQueue(deadQueue.queue, 'learna.events.dlx', '')
        const eventId = randomUUID()
        channel.sendToQueue(`${name}.events`, Buffer.from(JSON.stringify({ eventId, eventType: 'task.task-created.v1' })))
        let deadMessage
        for (let attempt = 0; attempt < 50; attempt += 1) {
          deadMessage = await channel.get(deadQueue.queue, { noAck: true })
          if (deadMessage) {
            break
          }
          await wait(100)
        }
        expect(deadMessage).toBeTruthy()
        expect(JSON.parse(deadMessage.content.toString()).eventId).toBe(eventId)
        await flushQueue()
        await wait(100)
        expect(calls).toBe(1)
        expect((await channel.checkQueue(`${name}.events`)).messageCount).toBe(0)
      } finally {
        disableReceiver()
        await bus.close()
        await channel.deleteQueue(`${name}.events`)
        await channel.close()
        await connection.close()
        receiver.closeAllConnections()
        await new Promise((resolve) => receiver.close(resolve))
      }
    }, 15000)
  }

  for (const failure of ['429', '500', 'timeout', 'disconnect']) {
    it(`接收器 ${failure} 时真实 cron 仍继续执行，LLM 原异常仍传播`, async () => {
      const receiver = createFailureReceiver(failure)
      await new Promise((resolve) => receiver.listen(0, '127.0.0.1', resolve))
      const scheduler = new Scheduler()
      try {
        enableReceiver(receiver, 'b')
        const originalError = new Error('PRIVATE_LLM_MARKER')
        let executions = 0
        scheduler.register({
          name: 'insight-reconcile',
          cronTime: '* * * * * *',
          handler: async () => {
            executions += 1
            await observeCall({ purpose: 'classify', provider: 'fake', model: 'fake', requestPayload: {} }, async () => {
              throw originalError
            })
          },
        })
        for (let attempt = 0; attempt < 40 && executions < 2; attempt += 1) {
          await wait(100)
        }
        expect(executions).toBeGreaterThanOrEqual(2)
        // 先停止周期任务，避免等待排空时又不断产生新的待发事件。
        scheduler.shutdown()
        await flushQueue()
        await expect(observeCall({ purpose: 'classify', provider: 'fake', model: 'fake', requestPayload: {} }, async () => {
          throw originalError
        })).rejects.toBe(originalError)
      } finally {
        scheduler.shutdown()
        disableReceiver()
        receiver.closeAllConnections()
        await new Promise((resolve) => receiver.close(resolve))
      }
    }, 15000)
  }
})
