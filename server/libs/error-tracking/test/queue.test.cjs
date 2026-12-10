/** 使用本机接收器验证队列上限与丢弃指标，不使用真实业务数据。 */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const { initErrorTracking, reportHttpError, flushQueue } = require('../dist')
const { renderMetrics } = require('@server/metrics')

test('有界队列满后丢新并记录固定原因码', async () => {
  let received = 0
  const receiver = http.createServer((request, response) => {
    request.resume()
    request.on('end', () => {
      received += 1
      response.writeHead(200)
      response.end()
    })
  })
  await new Promise((resolve) => receiver.listen(0, '127.0.0.1', resolve))
  try {
    process.env.ERROR_TRACKING_URL = `http://127.0.0.1:${receiver.address().port}/api/1/envelope/`
    process.env.ERROR_TRACKING_KEY = 'c'.repeat(32)
    process.env.ERROR_TRACKING_ENV = 'gate'
    initErrorTracking('gateway')
    for (let index = 0; index < 260; index += 1) {
      reportHttpError('UNEXPECTED', 'GET', '/unmatched', 500 + Math.floor(index / 5))
    }
    assert.match(await renderMetrics(), /learna_error_tracking_outcomes_total\{reason="QUEUE_FULL"\} 4/)
    await flushQueue()
    assert.equal(received, 256)
  } finally {
    delete process.env.ERROR_TRACKING_URL
    delete process.env.ERROR_TRACKING_KEY
    delete process.env.ERROR_TRACKING_ENV
    initErrorTracking('gateway')
    receiver.closeAllConnections()
    await new Promise((resolve) => receiver.close(resolve))
  }
})
