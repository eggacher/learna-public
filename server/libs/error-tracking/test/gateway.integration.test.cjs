/** 使用真实网关代理和隔离接收器核对代理故障响应与上报。 */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const express = require('../../../apps/gateway/node_modules/express')
const { mountGatewayRouter } = require('../../../apps/gateway/dist/proxy/gateway-router')
const { initErrorTracking, flushQueue } = require('../dist')

async function listen(server) {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return server.address().port
}

test('真实代理上游不可用时保留 504，错误信封不含请求敏感标记', async () => {
  const received = []
  const receiver = http.createServer((request, response) => {
    const chunks = []
    request.on('data', (chunk) => chunks.push(chunk))
    request.on('end', () => {
      received.push({ body: Buffer.concat(chunks).toString(), headers: request.headers, url: request.url })
      response.writeHead(200)
      response.end()
    })
  })
  const receiverPort = await listen(receiver)
  const unavailable = http.createServer()
  const unavailablePort = await listen(unavailable)
  await new Promise((resolve) => unavailable.close(resolve))
  const upstream = `http://127.0.0.1:${unavailablePort}`
  const app = express()
  mountGatewayRouter(app, {
    internalToken: 'test', secret: 'test', accountUrl: upstream, taskUrl: upstream, gradingUrl: upstream,
    mistakeUrl: upstream, reviewUrl: upstream, insightUrl: upstream, tutorUrl: upstream,
    notifyUrl: upstream, materialUrl: upstream,
  })
  const gateway = http.createServer(app)
  const gatewayPort = await listen(gateway)
  try {
    process.env.ERROR_TRACKING_URL = `http://127.0.0.1:${receiverPort}/api/1/envelope/`
    process.env.ERROR_TRACKING_KEY = 'a'.repeat(32)
    process.env.ERROR_TRACKING_ENV = 'gate'
    initErrorTracking('gateway')
    const response = await fetch(`http://127.0.0.1:${gatewayPort}/api/v1/auth/login?secret=PRIVATE_MARKER`, {
      method: 'POST', headers: { 'x-sensitive': 'PRIVATE_MARKER' },
    })
    assert.equal(response.status, 504)
    await response.text()
    await flushQueue()
    assert.equal(received.length, 1)
    assert.equal(JSON.stringify(received[0]).includes('PRIVATE_MARKER'), false)
    const event = JSON.parse(received[0].body.split('\n')[2])
    assert.deepEqual(event.fingerprint, ['HTTP_PROBLEM', 'gateway', 'POST', '/api/v1/*', '504', 'OTHER'])
  } finally {
    delete process.env.ERROR_TRACKING_URL
    delete process.env.ERROR_TRACKING_KEY
    delete process.env.ERROR_TRACKING_ENV
    initErrorTracking('gateway')
    await new Promise((resolve) => gateway.close(resolve))
    await new Promise((resolve) => receiver.close(resolve))
  }
})
