/**
 * 批改服务集成测试的共用辅助：真实网关链路 + 随机账号隔离数据。
 * 与 task 的 support.mjs 同款起点，额外提供「上传一张真实 PNG」与 multipart 请求。
 */
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { PrismaClient } from '../src/generated/client/index.js'
import { loadEnv } from '@server/http'

loadEnv()

const here = dirname(fileURLToPath(import.meta.url))
export const fixtures = join(here, 'fixtures')
export const gateway = process.env.GATEWAY_URL ?? 'http://localhost:3000'
export const db = new PrismaClient()

const password = 'test-password-123'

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

export async function makeAccount(prefix = 's4') {
  const username = `${prefix}_${randomUUID().slice(0, 12)}`
  const result = await request('/auth/register', { method: 'POST', body: { username, password } })
  assert.equal(result.status, 201)
  return result.body.accessToken
}

export async function makeChild(token, nickname = '批改测试') {
  const result = await request('/children', {
    token,
    method: 'POST',
    body: { nickname, gradeLevel: 'GRADE_4' },
  })
  assert.equal(result.status, 201)
  return result.body.childId
}

export async function makeTask(token, childId, body = { title: '待检查任务', subject: 'MATH' }) {
  const result = await request(`/children/${childId}/tasks`, { token, method: 'POST', body })
  assert.equal(result.status, 201)
  return result.body.taskId
}

/** multipart 上传；file 缺省时用测试夹具里的真实 PNG。 */
export async function uploadImage(token, childId, { file = 'page.png', bytes, contentType = 'image/png' } = {}) {
  const content = bytes ?? readFileSync(join(fixtures, file))
  const form = new FormData()
  form.append('image', new Blob([content], { type: contentType }), file)
  const response = await fetch(gateway + `/api/v1/children/${childId}/grading-images`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}` },
    body: form,
  })
  return { status: response.status, body: await response.json() }
}

export async function createReport(token, childId, body, key = randomUUID()) {
  return request(`/children/${childId}/grading-reports`, {
    token,
    method: 'POST',
    body,
    headers: { 'idempotency-key': key },
  })
}

/** 直接请求签名文件地址（不带 JWT），验证签名即凭据。 */
export async function fetchFile(url) {
  const response = await fetch(url)
  return { status: response.status, contentType: response.headers.get('content-type') }
}
