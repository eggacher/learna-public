/**
 * 通知服务集成测试的共用辅助：真实网关链路 + 随机账号隔离数据。
 * 设备是账号级资源，所以不需要建孩子档案；推送断言走 fake 适配器落盘的 JSONL。
 */
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { PrismaClient as NotifyPrismaClient } from '../src/generated/client/index.js'
import { RabbitEventBus } from '@server/bus'
import { makeEnvelope } from '@server/bus'
import { loadEnv } from '@server/http'

loadEnv()

export const gateway = process.env.GATEWAY_URL ?? 'http://localhost:3000'
/** 内部端点不经网关（网关只转发 /api/v1/*，且会强加 JWT）：直连服务端口。 */
export const notifyUrl = process.env.NOTIFY_URL ?? 'http://localhost:3009'
/** 通知库：造「已积压的 outbox」「失效设备」这类接口造不出来的前提时用。 */
export const notifyDb = new NotifyPrismaClient()
/** fake 适配器的落盘目录：与 createFakePushTransport 的缺省一致。 */
export const pushLogFile = path.join(
  process.env.NOTIFY_FAKE_PUSH_DIR ?? path.join('.data', 'notify', 'push'),
  'pushes.jsonl',
)

/** 事件总线：模拟 S6/S7 发布事件，验证消费端语义（与 S7 测试同一手法）。 */
export const bus = new RabbitEventBus(process.env.RABBITMQ_URL ?? 'amqp://localhost:5672')
export const internalToken = process.env.INTERNAL_TOKEN ?? 'dev-internal-change-me'

const password = 'test-password-123'

export async function request(pathname, { token, method = 'GET', body, headers = {} } = {}) {
  const response = await fetch(gateway + '/api/v1' + pathname, {
    method,
    headers: {
      'content-type': 'application/json',
      ...headers,
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await response.text()
  return { status: response.status, body: text ? JSON.parse(text) : null }
}

export async function makeAccount(prefix = 's9') {
  const username = `${prefix}_${randomUUID().slice(0, 12)}`
  const result = await request('/auth/register', { method: 'POST', body: { username, password } })
  assert.equal(result.status, 201)
  return result.body.accessToken
}

/** 极光 RegistrationID 形态：字母数字；测试用随机串，保证账号间不互相干扰。 */
export function makeRegistrationId(prefix = 'reg') {
  return `${prefix}${randomUUID().replace(/-/g, '').slice(0, 18)}`
}

export function registerDevice(token, registrationId, platform = 'ANDROID', idempotencyKey) {
  return request('/notify/devices', {
    token,
    method: 'POST',
    body: { registrationId, platform },
    headers: idempotencyKey ? { 'idempotency-key': idempotencyKey } : {},
  })
}

export function unregisterDevice(token, registrationId) {
  return request(`/notify/devices/${encodeURIComponent(registrationId)}`, { token, method: 'DELETE' })
}

export function listDevices(token) {
  return request('/notify/devices', { token })
}

/** 读 fake 适配器落盘的推送记录；文件还没生成时返回空数组。 */
export async function readPushLog() {
  try {
    const text = await readFile(pushLogFile, 'utf8')
    return text
      .split('\n')
      .filter((line) => line.trim())
      .map((line) => JSON.parse(line))
  } catch {
    return []
  }
}

export async function makeChild(token, nickname = '提醒测试') {
  const result = await request('/children', {
    token,
    method: 'POST',
    body: { nickname, gradeLevel: 'GRADE_4' },
  })
  assert.equal(result.status, 201)
  return result.body.childId
}

/** 模拟上游发布（D6 信封）：childId 必带，traceId 随机。 */
export async function publishDomainEvent(eventType, payload) {
  await bus.publish(
    makeEnvelope({
      eventType,
      actor: { type: 'SCHEDULER', id: 'notify-test' },
      traceId: randomUUID(),
      childId: payload.childId,
      payload,
    }),
  )
}

/** 等到 outbox 出现满足条件的行（消费是异步的）。 */
export async function waitForOutbox(predicate, timeoutMs = 20_000) {
  const startedAt = Date.now()
  for (;;) {
    const rows = await notifyDb.notificationOutbox.findMany({ orderBy: { createdAt: 'desc' } })
    const hit = rows.find(predicate)
    if (hit) return hit
    if (Date.now() - startedAt > timeoutMs) {
      throw new Error(`outbox 未在 ${timeoutMs}ms 内出现目标行；当前 ${rows.length} 行`)
    }
    await new Promise((resolve) => setTimeout(resolve, 300))
  }
}

/** 内部触发入口：测试不能等到 16:30，用它立刻领一次。 */
export async function dispatchNow(kind) {
  const response = await fetch(`${notifyUrl}/internal/notify/dispatch`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-internal-token': internalToken },
    body: JSON.stringify({ kind }),
  })
  return { status: response.status, body: await response.json() }
}

/**
 * 清掉此前运行遗留的 PENDING 行：一旦过了推送时刻（16:30 / 周一 08:00），
 * 这些行全部「到点」，dispatchNow 的全局计数（sent/noDevice）会被它们打脏；
 * 同时服务的到点领取也可能抢走用例刚造的行。各用例的行都是现造的，
 * 套件开跑前清一次不破坏任何前提，只把计数恢复到确定态。
 */
export async function purgeStalePendingOutbox() {
  await notifyDb.notificationOutbox.deleteMany({ where: { status: 'PENDING' } })
}
