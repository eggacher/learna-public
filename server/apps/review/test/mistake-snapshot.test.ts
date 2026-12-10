/** 错题快照调用区分不存在与服务不可用，避免误报错题失效。 */
import { createServer, type Server } from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'
import { MistakeSnapshotClient } from '../src/reviews/mistake.client'

let server: Server | undefined
const originalUrl = process.env.MISTAKE_INTERNAL_URL

afterEach(async () => {
  if (server) {
    await new Promise<void>((resolve, reject) => server!.close((error) => error ? reject(error) : resolve()))
    server = undefined
  }
  if (originalUrl === undefined) {
    delete process.env.MISTAKE_INTERNAL_URL
  } else {
    process.env.MISTAKE_INTERNAL_URL = originalUrl
  }
})

async function startServer(status: number, body: string): Promise<MistakeSnapshotClient> {
  server = createServer((_request, response) => {
    response.writeHead(status, { 'content-type': 'application/json' })
    response.end(body)
  })
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') {
    throw new Error('测试服务器未启动')
  }
  process.env.MISTAKE_INTERNAL_URL = `http://127.0.0.1:${address.port}`
  return new MistakeSnapshotClient()
}

describe('错题快照 > 举一反三', () => {
  it('404 才返回不存在', async () => {
    const client = await startServer(404, '{}')
    await expect(client.fetchSnapshot('child', 'missing', { requireAvailable: true })).resolves.toBeNull()
  })

  it.each([[500, '{}'], [200, 'not-json']])('上游 HTTP %i 或无效响应时提示服务不可用', async (status, body) => {
    const client = await startServer(status, body)
    await expect(client.fetchSnapshot('child', 'mistake', { requireAvailable: true })).rejects.toMatchObject({
      type: 'REVIEW_MISTAKE_UNAVAILABLE',
    })
    await expect(client.fetchSnapshot('child', 'mistake')).resolves.toBeNull()
  })

  it('连接失败时提示服务不可用', async () => {
    process.env.MISTAKE_INTERNAL_URL = 'http://127.0.0.1:1'
    const client = new MistakeSnapshotClient()
    await expect(client.fetchSnapshot('child', 'mistake', { requireAvailable: true })).rejects.toMatchObject({
      type: 'REVIEW_MISTAKE_UNAVAILABLE',
    })
  })
})
