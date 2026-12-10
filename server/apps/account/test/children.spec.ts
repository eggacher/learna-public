/** 验证 S1 档案、归属隔离和次日上限的真实接口行为。 */
import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { loadEnv } from '@server/http'
import { PrismaService } from '../src/prisma/prisma.module'
import { toShanghaiDate } from '../src/children/profile-helpers'

loadEnv()

const gateway = process.env.GATEWAY_URL ?? 'http://localhost:3000'
const account = process.env.ACCOUNT_INTERNAL_URL ?? 'http://localhost:3001'
async function api(
  path: string,
  token?: string,
  method = 'GET',
  body?: unknown,
  base = gateway + '/api/v1',
) {
  const response = await fetch(base + path, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: 'Bearer ' + token } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: response.status, body: await response.json() }
}
async function register() {
  const username = 'child_' + randomUUID().slice(0, 8)
  const result = await api('/auth/register', undefined, 'POST', {
    username,
    password: 'correct-pass-123',
  })
  expect(result.status).toBe(201)
  return { token: result.body.accessToken, username }
}
describe('S1 B 档案', () => {
  it('AC-037/009 最小建档、可选字段修改清空、换设备恢复', async () => {
    const user = await register()
    const child = await api('/children', user.token, 'POST', {
      nickname: '小明',
      gradeLevel: 'GRADE_3',
    })
    expect(child.status).toBe(201)
    expect(child.body.reviewLimit).toBe(10)
    expect(child.body.textbookMath).toBeNull()
    const path = '/children/' + child.body.childId
    expect(
      (
        await api(path, user.token, 'PATCH', {
          avatarUrl: 'avatar',
          textbookMath: '人教版',
        })
      ).status,
    ).toBe(200)
    await api(path, user.token, 'PATCH', { avatarUrl: null })
    const login = await api('/auth/login', undefined, 'POST', {
      username: user.username,
      password: 'correct-pass-123',
      deviceLabel: 'tablet',
    })
    const list = await api('/children', login.body.accessToken)
    expect(list.body.children[0]).toMatchObject({
      childId: child.body.childId,
      avatarUrl: null,
      textbookMath: '人教版',
    })
    expect(
      (
        await api('/children', user.token, 'POST', {
          nickname: '',
          gradeLevel: 'GRADE_3',
        })
      ).status,
    ).toBe(400)
    expect(
      (await api(path, user.token, 'PATCH', { gradeLevel: 'GRADE_1' })).status,
    ).toBe(400)
  })
  it('AC-008 网关及 account 直接访问均拒绝跨账号修改', async () => {
    const a = await register(),
      b = await register()
    const child = await api('/children', a.token, 'POST', {
      nickname: 'A',
      gradeLevel: 'GRADE_4',
    })
    const path = '/children/' + child.body.childId
    for (const base of [gateway + '/api/v1', account]) {
      expect(
        (await api(path, b.token, 'PATCH', { nickname: 'B' }, base)).status,
      ).toBe(403)
      expect(
        (
          await api(
            path + '/review-limit',
            b.token,
            'PATCH',
            { value: 30 },
            base,
          )
        ).status,
      ).toBe(403)
    }
    expect((await api('/children', b.token)).body.children).toEqual([])
  })
  it('内部查询及调试端点缺失/错误令牌 401，正确令牌可用', async () => {
    const a = await register()
    const child = await api('/children', a.token, 'POST', {
      nickname: 'A',
      gradeLevel: 'GRADE_4',
    })
    for (const path of [
      '/internal/children/' + child.body.childId + '/ownership',
      '/internal/s0/debug-events',
    ]) {
      for (const token of [
        '',
        'wrong',
        process.env.INTERNAL_TOKEN ?? 'dev-internal-change-me',
      ]) {
        const res = await fetch(account + path, {
          headers: { 'x-internal-token': token },
        })
        expect(res.status).toBe(token && token !== 'wrong' ? 200 : 401)
      }
    }
  })
  it('上限边界、重复设置及跨日后再次设置', async () => {
    const a = await register()
    const child = await api('/children', a.token, 'POST', {
      nickname: 'A',
      gradeLevel: 'GRADE_4',
    })
    const path = '/children/' + child.body.childId + '/review-limit'
    for (const value of [9, 101, 10.5, '20', null]) {
      const result = await api(path, a.token, 'PATCH', { value })
      expect(result.status).toBe(400)
      expect(result.body.type).toBe('ACCOUNT_REVIEW_LIMIT_OUT_OF_RANGE')
    }
    await api(path, a.token, 'PATCH', { value: 10 })
    const result = await api(path, a.token, 'PATCH', { value: 100 })
    expect(result.body).toMatchObject({
      reviewLimit: 10,
      pendingReviewLimit: 100,
    })
    const prisma = new PrismaService()
    try {
      await prisma.child.update({
        where: { id: child.body.childId },
        data: { pendingEffectiveFrom: new Date('2020-01-01') },
      })
      const list = await api('/children', a.token)
      expect(list.body.children[0]).toMatchObject({
        reviewLimit: 100,
        pendingReviewLimit: null,
        pendingEffectiveFrom: null,
      })
      await prisma.child.update({
        where: { id: child.body.childId },
        data: {
          pendingReviewLimit: 30,
          pendingEffectiveFrom: new Date('2020-01-01'),
        },
      })
      const next = await api(path, a.token, 'PATCH', { value: 40 })
      expect(next.body).toMatchObject({
        reviewLimit: 30,
        pendingReviewLimit: 40,
      })
    } finally {
      await prisma.$disconnect()
    }
  })
  it('上海零点边界', () => {
    expect(toShanghaiDate(new Date('2026-10-29T15:59:59Z'))).toBe('2026-10-29')
    expect(toShanghaiDate(new Date('2026-10-29T16:00:00Z'))).toBe('2026-10-30')
  })
})
