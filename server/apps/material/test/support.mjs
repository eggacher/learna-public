/**
 * 教辅服务集成测试的共用辅助：真实网关链路 + 随机账号隔离数据（与 S5 同做法）。
 * 解析链路走服务内真实 worker（fake OCR + fake 抽取），数据库直连只用于验证落库结果。
 */
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { PrismaClient as MaterialPrismaClient } from '../src/generated/client/index.js'
import { loadEnv } from '@server/http'

loadEnv()

const here = dirname(fileURLToPath(import.meta.url))
export const fixtures = join(here, 'fixtures')
export const gateway = process.env.GATEWAY_URL ?? 'http://localhost:3000'
/** 教辅库：验证解析落库与状态机，不经接口。 */
export const materialDb = new MaterialPrismaClient()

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

export async function makeAccount(prefix = 's13') {
  const username = `${prefix}_${randomUUID().slice(0, 12)}`
  const result = await request('/auth/register', { method: 'POST', body: { username, password } })
  assert.equal(result.status, 201)
  return result.body.accessToken
}

export async function makeChild(token, nickname = '教辅测试') {
  const result = await request('/children', {
    token,
    method: 'POST',
    body: { nickname, gradeLevel: 'GRADE_4' },
  })
  assert.equal(result.status, 201)
  return result.body.childId
}

/** 批量上传教辅文件：files 是 [{ name, content, type }]。 */
export async function uploadMaterials(token, childId, files) {
  const form = new FormData()
  for (const file of files) {
    form.append('files', new Blob([file.content], { type: file.type }), file.name)
  }
  const response = await fetch(gateway + `/api/v1/children/${childId}/materials`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}` },
    body: form,
  })
  return { status: response.status, body: await response.json() }
}

/** 轮询解析终态（DRAFT/FAILED）；门禁 fake 链路应在秒级完成。 */
export async function waitForMaterial(token, childId, materialId, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const detail = await request(`/children/${childId}/materials/${materialId}`, { token })
    if (detail.status === 200 && ['DRAFT', 'CONFIRMED', 'FAILED'].includes(detail.body.status)) return detail.body
    await new Promise((resolve) => setTimeout(resolve, 300))
  }
  throw new Error(`material ${materialId} 未在 ${timeoutMs}ms 内到达终态`)
}

/** 教辅服务直连地址：internal 端点（检索/重建）不经网关。 */
export const materialUrl = process.env.MATERIAL_URL ?? 'http://localhost:3010'

/** internal 检索：听写走 mode=exact，解惑走缺省双路。 */
export async function searchMaterials(childId, { q, section, kind, mode } = {}) {
  const params = new URLSearchParams()
  if (q !== undefined) params.set('q', q)
  if (section !== undefined) params.set('section', section)
  if (kind !== undefined) params.set('kind', kind)
  if (mode !== undefined) params.set('mode', mode)
  const response = await fetch(`${materialUrl}/internal/children/${childId}/material-search?${params}`, {
    headers: { 'x-internal-token': process.env.INTERNAL_TOKEN ?? 'dev-internal-change-me' },
  })
  return { status: response.status, body: await response.json() }
}
