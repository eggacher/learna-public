/**
 * 辅导服务集成测试的共用辅助：真实网关链路 + 随机账号隔离数据。
 * 回应由真实 worker 异步生成（测试不手动触发），因此用例一律轮询到终态；
 * 只有「生成失败后的重试」这种无法用接口造出来的前提才直接写库。
 */
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { PrismaClient as TutorPrismaClient } from '../src/generated/client/index.js'
import { loadEnv } from '@server/http'

loadEnv()

export const gateway = process.env.GATEWAY_URL ?? 'http://localhost:3000'
/** 辅导库：只用于造「生成失败」这类接口造不出来的前提。 */
export const tutorDb = new TutorPrismaClient()

const password = 'test-password-123'
/** 响应占位轮询上限：worker 每 3 秒扫一次，30 秒足够本机跑完一轮生成。 */
const REPLY_TIMEOUT_MS = 30_000

export async function request(path, { token, method = 'GET', body, headers = {} } = {}) {
  const response = await fetch(gateway + '/api/v1' + path, {
    method,
    headers: {
      'content-type': 'application/json',
      ...headers,
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: response.status, body: await response.json() }
}

export async function makeAccount(prefix = 's8') {
  const username = `${prefix}_${randomUUID().slice(0, 12)}`
  const result = await request('/auth/register', { method: 'POST', body: { username, password } })
  assert.equal(result.status, 201)
  return result.body.accessToken
}

/** 换设备场景需要用户名：重新登录拿新 token，验证会话与消息能从服务端查回。 */
export async function makeAccountWithCredentials(prefix = 's8') {
  const username = `${prefix}_${randomUUID().slice(0, 12)}`
  const result = await request('/auth/register', { method: 'POST', body: { username, password } })
  assert.equal(result.status, 201)
  return { username, token: result.body.accessToken }
}

export async function login(username) {
  const result = await request('/auth/login', { method: 'POST', body: { username, password } })
  assert.equal(result.status, 200)
  return result.body.accessToken
}

export async function makeChild(token, nickname = '辅导测试') {
  const result = await request('/children', {
    token,
    method: 'POST',
    body: { nickname, gradeLevel: 'GRADE_4' },
  })
  assert.equal(result.status, 201)
  return result.body.childId
}

export async function createSession(token, childId, body, idempotencyKey) {
  return request(`/children/${childId}/tutor/sessions`, {
    token,
    method: 'POST',
    body,
    headers: idempotencyKey ? { 'idempotency-key': idempotencyKey } : {},
  })
}

export async function sendMessage(token, childId, sessionId, body, idempotencyKey) {
  return request(`/children/${childId}/tutor/sessions/${sessionId}/messages`, {
    token,
    method: 'POST',
    body,
    headers: idempotencyKey ? { 'idempotency-key': idempotencyKey } : {},
  })
}

export async function listMessages(token, childId, sessionId, query = '', headers = {}) {
  return request(`/children/${childId}/tutor/sessions/${sessionId}/messages${query}`, { token, headers })
}

/** 轮询到「没有在途回应」为止；FAILED 也算终态（用例自行断言失败语义）。 */
export async function waitForReply(token, childId, sessionId) {
  const startedAt = Date.now()
  for (;;) {
    const page = await listMessages(token, childId, sessionId)
    assert.equal(page.status, 200)
    if (page.body.replyStatus === null || page.body.replyStatus === 'FAILED') return page.body
    if (Date.now() - startedAt > REPLY_TIMEOUT_MS) {
      throw new Error(`回应未在 ${REPLY_TIMEOUT_MS}ms 内落库：${JSON.stringify(page.body)}`)
    }
    await new Promise((resolve) => setTimeout(resolve, 300))
  }
}

/** 1×1 PNG：真实字节才能通过「只认真实图片」的校验。 */
export const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8AAAwAB/AL+3wAAAABJRU5ErkJggg==',
  'base64',
)

export async function uploadImage(token, childId, bytes = PNG_BYTES, fieldName = 'image', fileName = 'q.png') {
  const form = new FormData()
  form.append(fieldName, new Blob([bytes], { type: 'image/png' }), fileName)
  const response = await fetch(`${gateway}/api/v1/children/${childId}/tutor-images`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}` },
    body: form,
  })
  return { status: response.status, body: await response.json() }
}

/** 一段最小的 m4a 头（ftyp 盒）：够通过容器识别，不需能真正解码。 */
export function fakeM4aBytes() {
  const head = Buffer.from([0x00, 0x00, 0x00, 0x20])
  const ftyp = Buffer.from('ftypM4A ', 'ascii')
  return Buffer.concat([head, ftyp, Buffer.alloc(64, 0)])
}

export async function uploadAudio(token, childId, bytes = fakeM4aBytes()) {
  const form = new FormData()
  form.append('audio', new Blob([bytes], { type: 'audio/mp4' }), 'voice.m4a')
  const response = await fetch(`${gateway}/api/v1/children/${childId}/tutor-audio`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}` },
    body: form,
  })
  return { status: response.status, body: await response.json() }
}
