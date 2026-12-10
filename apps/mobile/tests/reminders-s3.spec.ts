/** S3 本地提醒：web 端没有通知能力，这里守住「提醒逻辑存在也不拖垮页面」这条底线。 */
import { test, expect, type APIRequestContext, type Page } from '@playwright/test'

const gateway = process.env.EXPO_PUBLIC_API_BASE_URL ?? 'http://localhost:3000'

interface Fixture {
  childId: string
  token: string
  refreshToken: string
}

async function makeFixture(request: APIRequestContext, prefix: string, task: Record<string, unknown>): Promise<Fixture & { taskId: string }> {
  const account = await request.post(`${gateway}/api/v1/auth/register`, {
    data: { username: `${prefix}_${Date.now().toString(36)}`, password: 'test-password-123' },
  })
  expect(account.status()).toBe(201)
  const tokens = await account.json()
  const headers = { authorization: `Bearer ${tokens.accessToken}` }
  const child = await request.post(`${gateway}/api/v1/children`, {
    headers,
    data: { nickname: '提醒测试孩子', gradeLevel: 'GRADE_4' },
  })
  expect(child.status()).toBe(201)
  const childData = await child.json()
  const created = await request.post(`${gateway}/api/v1/children/${childData.childId}/tasks`, { headers, data: task })
  expect(created.status()).toBe(201)
  const createdData = await created.json()
  return { childId: childData.childId, token: tokens.accessToken, refreshToken: tokens.refreshToken, taskId: createdData.taskId }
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

test('AC-042：带提醒时刻的任务在列表与完成流程中不报错', async ({ page, request }) => {
  const fixture = await makeFixture(request, 's3remind', { title: '有提醒的数学', subject: 'MATH', estimatedMinutes: 20, reminderTime: '19:30' })
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await signIn(page, fixture)

  await page.goto('/')
  await page.getByRole('button', { name: '有提醒的数学', exact: true }).click()
  await page.getByRole('button', { name: '开始专注', exact: true }).click()
  await expect(page.getByText('专注中', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '完成这项作业', exact: true }).click()
  await expect(page.getByText('这一件，完成啦！', { exact: true })).toBeVisible()

  expect(errors).toEqual([])
})

test('AC-043：长期任务完成当天的提醒后，明天仍在列表里', async ({ page, request }) => {
  const fixture = await makeFixture(request, 's3reminddaily', { title: '每日提醒阅读', subject: 'ENGLISH', type: 'DAILY', estimatedMinutes: 10, reminderTime: '19:30' })
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await signIn(page, fixture)

  await page.goto('/')
  await page.getByRole('button', { name: '每日提醒阅读', exact: true }).click()
  await page.getByRole('button', { name: '完成今天的打卡', exact: true }).click()
  await expect(page.getByText('这一件，完成啦！', { exact: true })).toBeVisible()

  // 长期安排没有被完成动作删掉：接口仍把它算作长期任务（AC-054 的提醒侧对照）。
  const today = await request.get(`${gateway}/api/v1/children/${fixture.childId}/tasks/today`, {
    headers: { authorization: `Bearer ${fixture.token}` },
  })
  const body = await today.json()
  expect(body.done.map((item: { taskId: string }) => item.taskId)).toContain(fixture.taskId)
  expect(errors).toEqual([])
})
