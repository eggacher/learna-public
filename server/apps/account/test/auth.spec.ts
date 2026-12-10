/**
 * S1 小步 A 集成测试：AC-039（注册）/ AC-038（登录）/ AC-056（多设备并存）。
 * 前提：本地服务在跑（pnpm dev），数据库/消息队列在跑（pnpm dev:infra）。
 * 命令：pnpm --filter @server/account test
 */
import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'

const GATEWAY = process.env.GATEWAY_URL ?? 'http://localhost:3000'

async function api(path: string, init?: RequestInit): Promise<{ status: number; body: any }> {
  const resp = await fetch(`${GATEWAY}/api/v1${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
  })
  const body = await resp.json().catch(() => null)
  return { status: resp.status, body }
}

function uniq(prefix: string): string {
  return `${prefix}_${randomUUID().slice(0, 8)}`
}

const PASSWORD = 'correct-pass-123'

describe('AC-039 注册', () => {
  it('未占用用户名注册成功，返回 token 对', async () => {
    const username = uniq('reg')
    const res = await api('/auth/register', { method: 'POST', body: JSON.stringify({ username, password: PASSWORD }) })
    expect(res.status).toBe(201)
    expect(typeof res.body.accessToken).toBe('string')
    expect(typeof res.body.refreshToken).toBe('string')
    expect(res.body.parentId).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/) // ULID
  })

  it('重名注册返回 409 ACCOUNT_USERNAME_TAKEN', async () => {
    const username = uniq('dup')
    await api('/auth/register', { method: 'POST', body: JSON.stringify({ username, password: PASSWORD }) })
    const res = await api('/auth/register', { method: 'POST', body: JSON.stringify({ username, password: PASSWORD }) })
    expect(res.status).toBe(409)
    expect(res.body.type).toBe('ACCOUNT_USERNAME_TAKEN')
  })

  it('密码不足 8 位返回 400', async () => {
    const res = await api('/auth/register', { method: 'POST', body: JSON.stringify({ username: uniq('short'), password: '1234567' }) })
    expect(res.status).toBe(400)
    expect(res.body.type).toBe('ACCOUNT_PASSWORD_INVALID')
  })
})

describe('AC-038 登录', () => {
  it('正确凭据登录成功，access token 可访问档案列表', async () => {
    const username = uniq('login')
    await api('/auth/register', { method: 'POST', body: JSON.stringify({ username, password: PASSWORD }) })
    const res = await api('/auth/login', { method: 'POST', body: JSON.stringify({ username, password: PASSWORD }) })
    expect(res.status).toBe(200)
    const children = await api('/children', { headers: { authorization: `Bearer ${res.body.accessToken}` } })
    expect(children.status).toBe(200)
    expect(Array.isArray(children.body.children)).toBe(true)
  })

  it('错误凭据返回 401 ACCOUNT_INVALID_CREDENTIALS，不泄露用户名是否存在', async () => {
    const username = uniq('bad')
    await api('/auth/register', { method: 'POST', body: JSON.stringify({ username, password: PASSWORD }) })
    const wrongPassword = await api('/auth/login', { method: 'POST', body: JSON.stringify({ username, password: 'wrong-pass-999' }) })
    expect(wrongPassword.status).toBe(401)
    expect(wrongPassword.body.type).toBe('ACCOUNT_INVALID_CREDENTIALS')
    const unknownUser = await api('/auth/login', { method: 'POST', body: JSON.stringify({ username: uniq('ghost'), password: 'whatever-123' }) })
    expect(unknownUser.status).toBe(401)
    expect(unknownUser.body.type).toBe('ACCOUNT_INVALID_CREDENTIALS')
  })

  it('全程无手机号字段', async () => {
    const username = uniq('nologin')
    const res = await api('/auth/register', { method: 'POST', body: JSON.stringify({ username, password: PASSWORD }) })
    expect(res.body.phone).toBeUndefined()
    expect(res.body.phoneNumber).toBeUndefined()
  })
})

describe('refresh 轮换与登出', () => {
  it('refresh 换新对；旧 refresh 重放 401', async () => {
    const username = uniq('rotate')
    const reg = await api('/auth/register', { method: 'POST', body: JSON.stringify({ username, password: PASSWORD }) })
    const first = await api('/auth/refresh', { method: 'POST', body: JSON.stringify({ refreshToken: reg.body.refreshToken }) })
    expect(first.status).toBe(200)
    expect(first.body.refreshToken).not.toBe(reg.body.refreshToken)
    const replay = await api('/auth/refresh', { method: 'POST', body: JSON.stringify({ refreshToken: reg.body.refreshToken }) })
    expect(replay.status).toBe(401)
    expect(replay.body.type).toBe('ACCOUNT_REFRESH_INVALID')
  })

  it('logout 后 refresh 被拒（幂等重复 logout 也成功）', async () => {
    const username = uniq('logout')
    const reg = await api('/auth/register', { method: 'POST', body: JSON.stringify({ username, password: PASSWORD }) })
    const out1 = await api('/auth/logout', { method: 'POST', body: JSON.stringify({ refreshToken: reg.body.refreshToken }) })
    expect(out1.status).toBe(200)
    const out2 = await api('/auth/logout', { method: 'POST', body: JSON.stringify({ refreshToken: reg.body.refreshToken }) })
    expect(out2.status).toBe(200)
    const after = await api('/auth/refresh', { method: 'POST', body: JSON.stringify({ refreshToken: reg.body.refreshToken }) })
    expect(after.status).toBe(401)
  })
})

describe('AC-056 多设备并存', () => {
  it('同一账号两设备各自登录/刷新互不干扰；登出设备 A 不影响设备 B', async () => {
    const username = uniq('multi')
    await api('/auth/register', { method: 'POST', body: JSON.stringify({ username, password: PASSWORD }) })
    const deviceA = await api('/auth/login', { method: 'POST', body: JSON.stringify({ username, password: PASSWORD, deviceLabel: 'phone' }) })
    const deviceB = await api('/auth/login', { method: 'POST', body: JSON.stringify({ username, password: PASSWORD, deviceLabel: 'tablet' }) })
    expect(deviceA.status).toBe(200)
    expect(deviceB.status).toBe(200)

    // 两设备的 access token 都有效
    const listA = await api('/children', { headers: { authorization: `Bearer ${deviceA.body.accessToken}` } })
    const listB = await api('/children', { headers: { authorization: `Bearer ${deviceB.body.accessToken}` } })
    expect(listA.status).toBe(200)
    expect(listB.status).toBe(200)

    // 设备 A 登出后，B 的 refresh 仍可轮换
    await api('/auth/logout', { method: 'POST', body: JSON.stringify({ refreshToken: deviceA.body.refreshToken }) })
    const refreshB = await api('/auth/refresh', { method: 'POST', body: JSON.stringify({ refreshToken: deviceB.body.refreshToken }) })
    expect(refreshB.status).toBe(200)
    const refreshA = await api('/auth/refresh', { method: 'POST', body: JSON.stringify({ refreshToken: deviceA.body.refreshToken }) })
    expect(refreshA.status).toBe(401)
  })
})
