/** 检查器抛错时默认丢弃，且不影响调用方。 */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const { initErrorTracking, reportHttpError, flushQueue } = require('../dist')
const { renderMetrics } = require('@server/metrics')

test('检查器异常时不发送信封，调用方不抛错', async () => {
  let received = 0
  const receiver = http.createServer((request, response) => {
    received += 1
    request.resume()
    response.end()
  })
  await new Promise((resolve) => receiver.listen(0, '127.0.0.1', resolve))
  const originalByteLength = Buffer.byteLength
  try {
    process.env.ERROR_TRACKING_URL = `http://127.0.0.1:${receiver.address().port}/api/1/envelope/`
    process.env.ERROR_TRACKING_KEY = 'd'.repeat(32)
    process.env.ERROR_TRACKING_ENV = 'gate'
    initErrorTracking('gateway')
    Buffer.byteLength = () => { throw new Error('PRIVATE_CHECKER_EXCEPTION') }
    assert.doesNotThrow(() => reportHttpError('UNEXPECTED', 'GET', '/unmatched', 500))
    Buffer.byteLength = originalByteLength
    await flushQueue()
    assert.equal(received, 0)
    assert.match(await renderMetrics(), /learna_error_tracking_outcomes_total\{reason="CHECK_FAILED"\} 1/)
  } finally {
    Buffer.byteLength = originalByteLength
    delete process.env.ERROR_TRACKING_URL
    delete process.env.ERROR_TRACKING_KEY
    delete process.env.ERROR_TRACKING_ENV
    initErrorTracking('gateway')
    receiver.closeAllConnections()
    await new Promise((resolve) => receiver.close(resolve))
  }
})
