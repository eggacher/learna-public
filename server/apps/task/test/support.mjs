/**
 * 任务服务集成测试的共用辅助：真实网关链路 + 随机账号隔离数据。
 * 断言语义见各测试文件，这里只负责搭好“已登录、已建档”的起点。
 */
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { PrismaClient } from '../src/generated/client/index.js'
import { loadEnv } from '@server/http'

loadEnv()

export const gateway = process.env.GATEWAY_URL ?? 'http://localhost:3000'
export const taskUrl = process.env.TASK_URL ?? 'http://localhost:3002'
export const db = new PrismaClient()

const password = 'test-password-123'

export async function request(path, { token, method = 'GET', body, base = gateway + '/api/v1', headers = {} } = {}) {
  const response = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', ...headers, ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: response.status, body: await response.json() }
}

export async function makeAccount(prefix = 's2') {
  const username = `${prefix}_${randomUUID().slice(0, 12)}`
  const result = await request('/auth/register', { method: 'POST', body: { username, password } })
  assert.equal(result.status, 201)
  return result.body.accessToken
}

export async function makeChild(token) {
  const result = await request('/children', { token, method: 'POST', body: { nickname: '测试', gradeLevel: 'GRADE_3' } })
  assert.equal(result.status, 201)
  return result.body.childId
}

/** 建一个普通任务并返回 taskId，专注相关用例都以此起步。 */
export async function makeTask(token, childId, body = { title: '专注任务', subject: 'MATH' }) {
  const result = await request(`/children/${childId}/tasks`, { token, method: 'POST', body })
  assert.equal(result.status, 201)
  return result.body.taskId
}
