/** 用回环接收器验证发送边界、默认禁用和固定窗口限流。 */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const { initErrorTracking, reportHttpError, reportMqError, reportCronError, reportProcessError, flushQueue, validateEnvelope } = require('../dist')

test('禁用态不发请求；受控事件经过信封检查后发送并受限流', async () => {
  const received = []
  const server = http.createServer((request, response) => {
    const chunks = []
    request.on('data', (chunk) => chunks.push(chunk))
    request.on('end', () => {
      received.push(Buffer.concat(chunks).toString())
      response.writeHead(200)
      response.end()
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    delete process.env.ERROR_TRACKING_URL
    initErrorTracking('gateway')
    reportHttpError('UNEXPECTED', 'GET', '/unmatched', 500)
    await flushQueue()
    assert.equal(received.length, 0)

    process.env.ERROR_TRACKING_URL = `http://127.0.0.1:${server.address().port}/api/1/envelope/`
    process.env.ERROR_TRACKING_KEY = 'a'.repeat(32)
    process.env.ERROR_TRACKING_ENV = 'gate'
    initErrorTracking('gateway')
    reportHttpError('PROBLEM', 'GET', '/healthz', 500)
    reportHttpError('PROBLEM', 'GET', '/metrics', 503)
    reportHttpError('PROBLEM', 'POST', '/unmatched', 400)
    await flushQueue()
    assert.equal(received.length, 0)
    for (let index = 0; index < 7; index += 1) {
      reportHttpError('UNEXPECTED', 'GET', '/unmatched', 500)
    }
    await flushQueue()
    assert.equal(received.length, 5)
    assert.ok(received.every(validateEnvelope))
    assert.ok(received.every((body) => !body.includes('敏感标记')))

    reportHttpError('PROBLEM', 'SECRET_METHOD', '/children/SECRET', 502)
    reportMqError('SECRET_EVENT')
    reportCronError('SECRET_JOB')
    reportProcessError()
    reportMqError('task.task-created.v1')
    reportCronError('insight-reconcile')
    await flushQueue()
    assert.equal(received.length, 10)
    assert.deepEqual(JSON.parse(received[7].split('\n')[2]).fingerprint, ['PROCESS_UNCAUGHT', 'gateway'])
    assert.deepEqual(JSON.parse(received[8].split('\n')[2]).fingerprint, ['MQ_HANDLER', 'gateway', 'task.task-created.v1'])
    assert.deepEqual(JSON.parse(received[9].split('\n')[2]).fingerprint, ['CRON_ERROR', 'gateway', 'insight-reconcile'])
    assert.ok(received.every((body) => !body.includes('SECRET')))
    const event = JSON.parse(received[5].split('\n')[2])
    assert.deepEqual(event.fingerprint, ['HTTP_PROBLEM', 'gateway', 'OTHER', '/unmatched', '502', 'OTHER'])
  } finally {
    delete process.env.ERROR_TRACKING_URL
    delete process.env.ERROR_TRACKING_KEY
    delete process.env.ERROR_TRACKING_ENV
    initErrorTracking('gateway')
    await new Promise((resolve) => server.close(resolve))
  }
})

test('接收器返回 500 时不向调用方传播故障', async () => {
  const server = http.createServer((_request, response) => {
    response.writeHead(500)
    response.end()
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    process.env.ERROR_TRACKING_URL = `http://127.0.0.1:${server.address().port}/api/1/envelope/`
    process.env.ERROR_TRACKING_KEY = 'a'.repeat(32)
    process.env.ERROR_TRACKING_ENV = 'gate'
    initErrorTracking('gateway')
    assert.doesNotThrow(() => reportMqError('task.task-created.v1'))
    await assert.doesNotReject(flushQueue())
  } finally {
    delete process.env.ERROR_TRACKING_URL
    delete process.env.ERROR_TRACKING_KEY
    delete process.env.ERROR_TRACKING_ENV
    initErrorTracking('gateway')
    await new Promise((resolve) => server.close(resolve))
  }
})
