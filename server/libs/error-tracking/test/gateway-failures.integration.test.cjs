/** 验证网关上报接收器失败时，不改变真实代理的 HTTP 响应。 */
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

for (const failure of ['429', '500', 'timeout', 'disconnect']) {
  test(`真实网关上游失败时，接收器 ${failure} 不改变 HTTP 响应`, async () => {
    const receiver = http.createServer((request, response) => {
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
      delete process.env.ERROR_TRACKING_URL
      initErrorTracking('gateway')
      const url = `http://127.0.0.1:${gatewayPort}/api/v1/auth/login?marker=PRIVATE`
      const baseline = await fetch(url, { method: 'POST' })
      const baselineBody = await baseline.text()
      process.env.ERROR_TRACKING_URL = `http://127.0.0.1:${receiverPort}/api/1/envelope/`
      process.env.ERROR_TRACKING_KEY = 'a'.repeat(32)
      process.env.ERROR_TRACKING_ENV = 'gate'
      initErrorTracking('gateway')
      const response = await fetch(url, { method: 'POST' })
      assert.equal(response.status, baseline.status)
      assert.equal(await response.text(), baselineBody)
      await assert.doesNotReject(flushQueue())
    } finally {
      delete process.env.ERROR_TRACKING_URL
      delete process.env.ERROR_TRACKING_KEY
      delete process.env.ERROR_TRACKING_ENV
      initErrorTracking('gateway')
      receiver.closeAllConnections()
      gateway.closeAllConnections()
      await new Promise((resolve) => receiver.close(resolve))
      await new Promise((resolve) => gateway.close(resolve))
    }
  })
}
