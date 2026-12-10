/** 配置切换时，新事件不得被旧接收器接收。 */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const { initErrorTracking, reportHttpError, flushQueue } = require('../dist')

async function listen(server) {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return server.address().port
}

test('发送进行中切换接收器，后续事件只发送到新地址', async () => {
  let unblock
  let requestStarted
  let oldCount = 0
  let newCount = 0
  const started = new Promise((resolve) => { requestStarted = resolve })
  const oldReceiver = http.createServer((request, response) => {
    oldCount += 1
    request.resume()
    unblock = () => response.end()
    requestStarted()
  })
  const newReceiver = http.createServer((request, response) => {
    newCount += 1
    request.resume()
    response.end()
  })
  const oldPort = await listen(oldReceiver)
  const newPort = await listen(newReceiver)
  try {
    process.env.ERROR_TRACKING_KEY = 'e'.repeat(32)
    process.env.ERROR_TRACKING_ENV = 'gate'
    process.env.ERROR_TRACKING_URL = `http://127.0.0.1:${oldPort}/api/1/envelope/`
    initErrorTracking('gateway')
    reportHttpError('UNEXPECTED', 'GET', '/unmatched', 500)
    const sending = flushQueue()
    await started
    process.env.ERROR_TRACKING_URL = `http://127.0.0.1:${newPort}/api/1/envelope/`
    initErrorTracking('gateway')
    reportHttpError('UNEXPECTED', 'POST', '/unmatched', 500)
    unblock()
    await sending
    await flushQueue()
    assert.equal(oldCount, 1)
    assert.equal(newCount, 1)
  } finally {
    delete process.env.ERROR_TRACKING_URL
    delete process.env.ERROR_TRACKING_KEY
    delete process.env.ERROR_TRACKING_ENV
    initErrorTracking('gateway')
    oldReceiver.closeAllConnections()
    newReceiver.closeAllConnections()
    await new Promise((resolve) => oldReceiver.close(resolve))
    await new Promise((resolve) => newReceiver.close(resolve))
  }
})
