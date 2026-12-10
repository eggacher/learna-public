/**
 * S33 学情每日任务记录（真实网关）：进行中、实际起止与人工修正。
 *
 * 专注会话直接经 API 建立，页面只负责回看——学情不重复放「开始 / 完成」入口。
 */
import { test, expect, type APIRequestContext, type Page } from '@playwright/test'

const gateway = process.env.EXPO_PUBLIC_API_BASE_URL ?? 'http://localhost:3000'

interface Fixture {
  childId: string
  token: string
  refreshToken: string
}

async function makeFixture(request: APIRequestContext): Promise<Fixture> {
  const account = await request.post(`${gateway}/api/v1/auth/register`, {
    data: {
      username: `s33_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
      password: 'test-password-123',
    },
  })
  expect(account.status()).toBe(201)
  const tokens = await account.json()
  const headers = { authorization: `Bearer ${tokens.accessToken}` }
  const child = await request.post(`${gateway}/api/v1/children`, {
    headers,
    data: { nickname: '每日记录孩子', gradeLevel: 'GRADE_4' },
  })
  expect(child.status()).toBe(201)
  const childData = await child.json()
  return { childId: childData.childId, token: tokens.accessToken, refreshToken: tokens.refreshToken }
}

async function signIn(page: Page, fixture: Fixture): Promise<void> {
  await page.addInitScript(({ access, refresh, localGateway }) => {
    localStorage.setItem('learna.accessToken', access)
    localStorage.setItem('learna.refreshToken', refresh)
    const nativeFetch = window.fetch.bind(window)
    window.fetch = (input, init) => {
      if (typeof input === 'string' && /^https?:/.test(input)) {
        const url = new URL(input)
        if (url.pathname.startsWith('/api/v1/')) return nativeFetch(localGateway + url.pathname + url.search, init)
      }
      return nativeFetch(input, init)
    }
  }, { access: fixture.token, refresh: fixture.refreshToken, localGateway: gateway })
}

async function createTask(request: APIRequestContext, fixture: Fixture, title: string): Promise<string> {
  const created = await request.post(`${gateway}/api/v1/children/${fixture.childId}/tasks`, {
    headers: { authorization: `Bearer ${fixture.token}` },
    data: { title, subject: 'MATH', estimatedMinutes: 20 },
  })
  expect(created.status()).toBe(201)
  return (await created.json()).taskId
}

test('S33 学情显示进行中任务、实际起止与时间线，不提供修正入口', async ({ page, request }) => {
  const fixture = await makeFixture(request)
  const runningId = await createTask(request, fixture, '正在做的练习')
  const idleId = await createTask(request, fixture, '还没开始的任务')
  const started = await request.post(
    `${gateway}/api/v1/children/${fixture.childId}/tasks/${runningId}/focus-sessions`,
    { headers: { authorization: `Bearer ${fixture.token}` }, data: { deviceId: 's33-e2e', plannedMinutes: 5 } },
  )
  expect(started.status()).toBe(201)

  await signIn(page, fixture)
  await page.goto('/insights')
  await expect(page.getByText('每天的任务记录', { exact: true })).toBeVisible({ timeout: 30_000 })

  // 进行中：状态、开始时刻、时间线条都在；未开始的不显示条
  await expect(page.getByText('进行中', { exact: true })).toBeVisible()
  await expect(page.getByText('待开始', { exact: true })).toBeVisible()
  await expect(page.getByText('当日时间线', { exact: true })).toBeVisible()
  await expect(page.getByText(/当前任务/)).toBeVisible()
  await expect(page.getByText('正在做的练习', { exact: true }).last()).toBeVisible()
  await expect(page.getByText(/^实际 \d{2}:\d{2} – —$/)).toBeVisible()

  // 修正入口暂不出现在页面（S33 卡：2026-12-10 用户要求先屏蔽，接口保留）
  await expect(page.getByRole('button', { name: '修正时间', exact: true })).toHaveCount(0)

  // 接口侧的修正能力保留（供以后放开入口），但页面当前不调用它：回执里没有修正标记
  const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10)
  const report = await request.get(
    `${gateway}/api/v1/children/${fixture.childId}/tasks/daily-report?date=${today}`,
    { headers: { authorization: `Bearer ${fixture.token}` } },
  )
  const item = (await report.json()).items.find((entry: { taskId: string }) => entry.taskId === runningId)
  expect(item.timeCorrected).toBe(false)
  expect(item.startedAt).not.toBeNull()
  const idle = (await report.json()).items.find((entry: { taskId: string }) => entry.taskId === idleId)
  expect(idle.startedAt).toBeNull()
})
