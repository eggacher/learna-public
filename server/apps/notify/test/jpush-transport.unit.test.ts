/**
 * 极光 REST 适配器的报文契约（D9.3）：用本地 stub 服务核对请求形状与错误翻译。
 * 不联网、不需要真实密钥——真机到达归 D 步验，这里只保证「发出去的东西长得对」。
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { createJpushTransport } from '../src/notify/push/providers/jpush-transport'
import { PUSH_ROUTES, type NotifyPushExtras } from '@learna/contracts'

interface CapturedRequest {
  url: string
  authorization: string
  body: Record<string, unknown>
}

const servers: ReturnType<typeof createServer>[] = []

/** 起一个只回一次响应的 stub 服务，返回它的 baseUrl 与「收到的请求」。 */
async function startStub(
  status: number,
  payload: unknown,
): Promise<{ baseUrl: string; captured: () => CapturedRequest | null }> {
  let captured: CapturedRequest | null = null
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      captured = {
        url: req.url ?? '',
        authorization: String(req.headers.authorization ?? ''),
        body: JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>,
      }
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(payload))
    })
  })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return { baseUrl: `http://127.0.0.1:${port}`, captured: () => captured }
}

const extras: NotifyPushExtras = {
  kind: 'REVIEW_REMINDER',
  childId: '01M6AAAAAAAAAAAAAAAAAAAAAA',
  childName: '小明',
  route: PUSH_ROUTES.reviewToday,
  date: '2026-11-02',
}

afterEach(() => {
  for (const server of servers.splice(0)) server.close()
})

describe('S9 极光适配器', () => {
  it('请求形状：Basic 认证 + all 平台 + registration_id 受众 + extras 同时挂 android/ios 与 message', async () => {
    const stub = await startStub(200, { sendno: '123456' })
    const transport = createJpushTransport({
      appKey: 'test-app-key',
      masterSecret: 'test-master-secret',
      baseUrl: stub.baseUrl,
      apnsProduction: false,
    })

    const result = await transport.send({
      registrationIds: ['reg-one', 'reg-two'],
      alert: '今天有 3 道复习题等着你',
      extras,
    })

    expect(result.ok).toBe(true)
    expect(result.providerMessageId).toBe('123456')

    const captured = stub.captured()!
    expect(captured.url).toBe('/v3/push')
    // base64(appKey:masterSecret)
    expect(captured.authorization).toBe(
      `Basic ${Buffer.from('test-app-key:test-master-secret').toString('base64')}`,
    )
    expect(captured.body.platform).toBe('all')
    expect(captured.body.audience).toEqual({ registration_id: ['reg-one', 'reg-two'] })
    const notification = captured.body.notification as Record<string, unknown>
    expect(notification.alert).toBe('今天有 3 道复习题等着你')
    // extras 三处都要有：安卓从 notification.android.extras 取，iOS 从 notification.ios.extras 取，
    // 冷启动点通知时 App 还可能在 message.extras 里找
    expect((notification.android as Record<string, unknown>).extras).toEqual(extras)
    expect((notification.ios as Record<string, unknown>).extras).toEqual(extras)
    expect((captured.body.message as Record<string, unknown>).extras).toEqual(extras)
    expect((captured.body.options as Record<string, unknown>).apns_production).toBe(false)
  })

  it('极光业务错误翻译成 ok=false，只带 HTTP 状态码与 errcode；回执正文可能回显推送文案，不保留', async () => {
    const stub = await startStub(400, { error: { code: 1011, message: 'cannot find user by this audience: 小明' } })
    const transport = createJpushTransport({
      appKey: 'k',
      masterSecret: 's',
      baseUrl: stub.baseUrl,
    })

    const result = await transport.send({ registrationIds: ['reg-one'], alert: 'x', extras })

    expect(result.ok).toBe(false)
    expect(result.providerMessageId).toBeNull()
    expect(result.error).toBe('HTTP_400: JPUSH_1011')
    expect(result.error).not.toContain('cannot find user')
    expect(result.error).not.toContain('小明')
  })

  it('回执不是 JSON 时只记 BAD_RESPONSE，不保留正文', async () => {
    const stub = await startStub(200, '虚构标记-回执正文')
    const transport = createJpushTransport({
      appKey: 'k',
      masterSecret: 's',
      baseUrl: stub.baseUrl,
    })

    const result = await transport.send({ registrationIds: ['reg-one'], alert: 'x', extras })

    expect(result.ok).toBe(false)
    expect(result.error).toBe('BAD_RESPONSE')
  })

  it('业务错误回执里没有数字 errcode 时只记 HTTP 状态码', async () => {
    const stub = await startStub(500, { error: { code: 'unknown', message: 'internal error' } })
    const transport = createJpushTransport({
      appKey: 'k',
      masterSecret: 's',
      baseUrl: stub.baseUrl,
    })

    const result = await transport.send({ registrationIds: ['reg-one'], alert: 'x', extras })

    expect(result.ok).toBe(false)
    expect(result.error).toBe('HTTP_500')
  })

  it('连不上极光也返回 ok=false（REQUEST_FAILED），不抛异常', async () => {
    // 端口 1 不会有服务在听：模拟网络不可达
    const transport = createJpushTransport({ appKey: 'k', masterSecret: 's', baseUrl: 'http://127.0.0.1:1' })

    const result = await transport.send({ registrationIds: ['reg-one'], alert: 'x', extras })

    expect(result.ok).toBe(false)
    expect(result.error).toMatch(/^REQUEST_FAILED/)
  })
})
