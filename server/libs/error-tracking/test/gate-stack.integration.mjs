/** 独立门禁栈端到端：并发虚构请求经过真实网关，验证接收信封及旁路。 */
import assert from 'node:assert/strict'
import { createServer } from 'node:http'

const received = []
const receiver = createServer((request, response) => {
  const chunks = []
  request.on('data', (chunk) => chunks.push(chunk))
  request.on('end', () => {
    received.push({ url: request.url, headers: request.headers, body: Buffer.concat(chunks).toString() })
    response.writeHead(200)
    response.end()
  })
})

await new Promise((resolve) => receiver.listen(31891, '127.0.0.1', resolve))
try {
  // 网关 upstream 专项测试指向未监听的端口，真实上游不可达由代理库返回 504。
  const responses = await Promise.all(Array.from({ length: 10 }, (_, index) => fetch(
    `http://127.0.0.1:3100/api/v1/auth/login?private=PRIVATE_QUERY_${index}`,
    { method: 'POST', headers: { 'x-trace-id': `PRIVATE_TRACE_${index}`, 'x-private': `PRIVATE_HEADER_${index}` } },
  )))
  for (const response of responses) {
    assert.equal(response.status, 504)
    await response.text()
  }
  const expectedClientError = await fetch('http://127.0.0.1:3100/api/v1/children', { headers: { 'x-private': 'PRIVATE_4XX' } })
  assert.equal(expectedClientError.status, 401)
  await expectedClientError.text()
  for (let attempt = 0; attempt < 80 && received.length < 5; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  assert.equal(received.length, 5, '相同 fingerprint 每分钟最多发送 5 条')
  for (const request of received) {
    assert.equal(request.url, '/api/1/envelope/')
    assert.equal(JSON.stringify(request).includes('PRIVATE_'), false)
    const lines = request.body.split('\n')
    assert.equal(lines.length, 3)
    assert.equal(JSON.parse(lines[1]).type, 'event')
    assert.deepEqual(JSON.parse(lines[2]).fingerprint, ['HTTP_PROBLEM', 'gateway', 'POST', '/api/v1/*', '504', 'OTHER'])
  }
  process.stdout.write('S22 真实网关并发信封检查通过\n')
} finally {
  receiver.closeAllConnections()
  await new Promise((resolve) => receiver.close(resolve))
}
