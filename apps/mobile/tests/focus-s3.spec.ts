/** S3 专注与打卡真实链路：正计时、暂停/继续、求助暂停与完成后的可选检查。 */
import { test, expect, type APIRequestContext, type Page } from '@playwright/test'

const gateway = process.env.EXPO_PUBLIC_API_BASE_URL ?? 'http://localhost:3000'

interface Fixture {
  childId: string
  token: string
  refreshToken: string
}

async function makeFixture(request: APIRequestContext, usernamePrefix: string): Promise<Fixture> {
  const account = await request.post(`${gateway}/api/v1/auth/register`, {
    // 并行的 phone/tablet worker 会在同一毫秒注册：只靠时间戳会撞名 409。
    data: { username: `${usernamePrefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`, password: 'test-password-123' },
  })
  expect(account.status()).toBe(201)
  const tokens = await account.json()
  const headers = { authorization: `Bearer ${tokens.accessToken}` }
  const child = await request.post(`${gateway}/api/v1/children`, {
    headers,
    data: { nickname: '专注测试孩子', gradeLevel: 'GRADE_4' },
  })
  expect(child.status()).toBe(201)
  const childData = await child.json()
  return { childId: childData.childId, token: tokens.accessToken, refreshToken: tokens.refreshToken }
}

/** 登录态注入：只把业务 API 导向本地网关，静态资源仍走 Expo 服务器。 */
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

/** 从无障碍标签读「已专注 X 分 Y 秒」，转成秒数。 */
async function readElapsedSeconds(page: Page): Promise<number> {
  const label = page.locator('[aria-label^="已专注"]').first()
  await expect(label).toBeVisible()
  const text = (await label.getAttribute('aria-label')) ?? ''
  const minutes = Number(/(\d+)\s*分/.exec(text)?.[1] ?? 0)
  const seconds = Number(/(\d+)\s*秒/.exec(text)?.[1] ?? 0)
  return minutes * 60 + seconds
}

test('预计用时滑杆双向拖动保存，失败时回弹到服务端值', async ({ page, request }) => {
  const fixture = await makeFixture(request, 's3slider')
  await signIn(page, fixture)
  const created = await request.post(`${gateway}/api/v1/children/${fixture.childId}/tasks`, {
    headers: { authorization: `Bearer ${fixture.token}` },
    data: { title: '滑杆回归任务', subject: 'MATH', estimatedMinutes: 20 },
  })
  expect(created.status()).toBe(201)
  const { taskId } = await created.json()
  await page.goto('/')
  await page.getByRole('button', { name: '滑杆回归任务', exact: true }).click()
  await page.getByRole('button', { name: '调整时长', exact: true }).click()
  const slider = page.locator('[aria-label^="预计用时 "]')
  await expect(slider).toHaveAttribute('aria-label', /^预计用时 20 分钟/)
  const bounds = await slider.boundingBox()
  if (!bounds) throw new Error('无法测量预计用时滑杆')
  const startX = bounds.x + bounds.width / 2
  const centerY = bounds.y + bounds.height / 2
  await page.mouse.move(startX, centerY)
  await page.mouse.down()
  await page.mouse.move(startX + 50, centerY, { steps: 5 })
  await page.mouse.up()
  await expect.poll(async () => {
    const response = await request.get(`${gateway}/api/v1/children/${fixture.childId}/tasks/today`, {
      headers: { authorization: `Bearer ${fixture.token}` },
    })
    const body = await response.json()
    return body.today.find((item: { taskId: string }) => item.taskId === taskId)?.estimatedMinutes
  }).toBeGreaterThan(20)
  const saved = Number(/^预计用时 (\d+) 分钟/.exec((await slider.getAttribute('aria-label')) ?? '')?.[1])
  let rejectedUpdate = false
  await page.route(`**/api/v1/children/${fixture.childId}/tasks/${taskId}`, async (route) => {
    if (route.request().method() === 'PATCH') {
      rejectedUpdate = true
      await route.fulfill({ status: 503, contentType: 'application/problem+json', body: JSON.stringify({ type: 'TASK_TEST_FAILURE', title: '模拟保存失败' }) })
      return
    }
    await route.continue()
  })
  const changedBounds = await slider.boundingBox()
  if (!changedBounds) throw new Error('无法测量预计用时滑杆')
  await page.mouse.move(changedBounds.x + changedBounds.width / 2, centerY)
  await page.mouse.down()
  await page.mouse.move(changedBounds.x + changedBounds.width / 2 - 50, centerY, { steps: 5 })
  const dragged = Number(/^预计用时 (\d+) 分钟/.exec((await slider.getAttribute('aria-label')) ?? '')?.[1])
  expect(dragged).toBeLessThan(saved)
  await page.mouse.up()
  await expect.poll(() => rejectedUpdate).toBe(true)
  await expect(slider).toHaveAttribute('aria-label', new RegExp(`^预计用时 ${saved} 分钟`))
  await page.getByRole('button', { name: '开始专注', exact: true }).click()
  await expect(page.getByText('专注中', { exact: true })).toBeVisible()
  await expect(slider).toHaveCount(0)
})

test('AC-031：正计时只增不减，暂停后冻结，继续后恢复', async ({ page, request }) => {
  const fixture = await makeFixture(request, 's3focus')
  await signIn(page, fixture)
  const created = await request.post(`${gateway}/api/v1/children/${fixture.childId}/tasks`, {
    headers: { authorization: `Bearer ${fixture.token}` },
    data: { title: '正计时任务', subject: 'MATH', estimatedMinutes: 20 },
  })
  expect(created.status()).toBe(201)

  await page.goto('/')
  await page.getByRole('button', { name: '正计时任务', exact: true }).click()
  await page.getByRole('button', { name: '开始专注', exact: true }).click()
  await expect(page.getByText('专注中', { exact: true })).toBeVisible()

  const firstReading = await readElapsedSeconds(page)
  await expect.poll(() => readElapsedSeconds(page), { timeout: 8000 }).toBeGreaterThan(firstReading)

  const cumulativeBeforePause = await page.getByText(/累计专注/).innerText()
  await page.getByRole('button', { name: '暂停', exact: true }).click()
  await expect(page.getByText('已暂停', { exact: true })).toBeVisible()
  const cumulativeAfterPause = await page.getByText(/累计专注/).innerText()
  const secondsOf = (text: string) => {
    const match = /累计专注 (\d+):(\d+)/.exec(text)
    return Number(match?.[1] ?? 0) * 60 + Number(match?.[2] ?? 0)
  }
  expect(secondsOf(cumulativeAfterPause)).toBeGreaterThanOrEqual(secondsOf(cumulativeBeforePause))
  const pausedAt = await readElapsedSeconds(page)
  await page.waitForTimeout(2000)
  expect(await readElapsedSeconds(page)).toBe(pausedAt)

  await page.getByRole('button', { name: '继续', exact: true }).click()
  await expect(page.getByText('专注中', { exact: true })).toBeVisible()
  await expect.poll(() => readElapsedSeconds(page), { timeout: 8000 }).toBeGreaterThan(pausedAt)
})

test('AC-032：求助自动暂停，返回后仍暂停，点继续才恢复', async ({ page, request }) => {
  const fixture = await makeFixture(request, 's3help')
  await signIn(page, fixture)
  await request.post(`${gateway}/api/v1/children/${fixture.childId}/tasks`, {
    headers: { authorization: `Bearer ${fixture.token}` },
    data: { title: '求助任务', subject: 'MATH', estimatedMinutes: 20 },
  })

  await page.goto('/')
  await page.getByRole('button', { name: '求助任务', exact: true }).click()
  await page.getByRole('button', { name: '开始专注', exact: true }).click()
  await expect(page.getByText('专注中', { exact: true })).toBeVisible()

  await page.getByRole('button', { name: '卡住了，问小书童', exact: true }).click()
  await expect(page.getByText('一起，把题想明白。', { exact: false })).toBeVisible()
  await page.getByRole('button', { name: '返回', exact: true }).click()
  await expect(page.getByText('求助中', { exact: true })).toBeVisible()
  const helpAt = await readElapsedSeconds(page)
  await page.waitForTimeout(1500)
  expect(await readElapsedSeconds(page)).toBe(helpAt)

  await page.getByRole('button', { name: '继续', exact: true }).click()
  await expect(page.getByText('专注中', { exact: true })).toBeVisible()
})

test('AC-001/014：完成任务无需报告，检查提示可直接跳过', async ({ page, request }) => {
  const fixture = await makeFixture(request, 's3done')
  await signIn(page, fixture)
  const created = await request.post(`${gateway}/api/v1/children/${fixture.childId}/tasks`, {
    headers: { authorization: `Bearer ${fixture.token}` },
    data: { title: '完成即结束的任务', subject: 'ENGLISH', estimatedMinutes: 10 },
  })
  const createdBody = await created.json()

  await page.goto('/')
  await page.getByRole('button', { name: '完成即结束的任务', exact: true }).click()
  await page.getByRole('button', { name: '开始专注', exact: true }).click()
  await expect(page.getByText('专注中', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '完成这项作业', exact: true }).click()

  await expect(page.getByText('这一件，完成啦！', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '不用检查，回到今日', exact: true }).click()

  const today = await request.get(`${gateway}/api/v1/children/${fixture.childId}/tasks/today`, {
    headers: { authorization: `Bearer ${fixture.token}` },
  })
  const todayBody = await today.json()
  expect(todayBody.done.map((item: { taskId: string }) => item.taskId)).toContain(createdBody.taskId)

  // 完成已联动收口会话与占用：再次开始专注应被拒绝（任务已完成）。
  const again = await request.post(`${gateway}/api/v1/children/${fixture.childId}/tasks/${createdBody.taskId}/focus-sessions`, {
    headers: { authorization: `Bearer ${fixture.token}` },
    data: { deviceId: 'device-e2e' },
  })
  expect(again.status()).toBe(409)
})

test('AC-054：长期任务点完成只完成当天，长期安排仍在', async ({ page, request }) => {
  const fixture = await makeFixture(request, 's3daily')
  await signIn(page, fixture)
  await request.post(`${gateway}/api/v1/children/${fixture.childId}/tasks`, {
    headers: { authorization: `Bearer ${fixture.token}` },
    data: { title: '每日专注阅读', subject: 'ENGLISH', type: 'DAILY', estimatedMinutes: 10 },
  })

  await page.goto('/')
  await page.getByRole('button', { name: '每日专注阅读', exact: true }).click()
  await page.getByRole('button', { name: '开始专注', exact: true }).click()
  await expect(page.getByText('专注中', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '完成今天的打卡', exact: true }).click()
  await expect(page.getByText('这一件，完成啦！', { exact: true })).toBeVisible()

  const today = await request.get(`${gateway}/api/v1/children/${fixture.childId}/tasks/today`, {
    headers: { authorization: `Bearer ${fixture.token}` },
  })
  const todayBody = await today.json()
  expect(todayBody.done).toHaveLength(1)
  expect(todayBody.done[0]).toMatchObject({ title: '每日专注阅读', type: 'DAILY' })
})

test('FOCUS-02：到时结束一轮，选择新时长后开始下一轮并保留记录', async ({ page, request }) => {
  const fixture = await makeFixture(request, 'rounds')
  await signIn(page, fixture)
  const created = await request.post(`${gateway}/api/v1/children/${fixture.childId}/tasks`, {
    headers: { authorization: `Bearer ${fixture.token}` },
    data: { title: '多轮专注任务', subject: 'MATH', estimatedMinutes: 10 },
  })
  expect(created.status()).toBe(201)
  const { taskId } = await created.json()
  let accelerated = false
  await page.route('**/api/v1/children/*/tasks/*/focus-sessions', async (route) => {
    const response = await route.fetch()
    if (route.request().method() === 'POST' && !accelerated && response.ok()) {
      accelerated = true
      const body = await response.json()
      await route.fulfill({ response, json: { ...body, focusDurationSec: 600 } })
      return
    }
    await route.fulfill({ response })
  })
  await page.goto('/')
  await page.getByRole('button', { name: '多轮专注任务', exact: true }).click()
  await page.getByRole('button', { name: '开始专注', exact: true }).click()
  await expect(page.getByText('这一轮专注结束啦，任务做完了吗？')).toBeVisible()
  const historyUrl = `${gateway}/api/v1/children/${fixture.childId}/tasks/${taskId}/focus-sessions`
  const headers = { authorization: `Bearer ${fixture.token}` }
  const beforeWait = await (await request.get(historyUrl, { headers })).json()
  await page.waitForTimeout(1500)
  const afterWait = await (await request.get(historyUrl, { headers })).json()
  expect(afterWait.focusDurationSec).toBe(beforeWait.focusDurationSec)
  expect(afterWait.items[0].state).toBe('FINISHED')
  await page.getByRole('button', { name: '还没做完，继续专注' }).click()
  await page.getByRole('button', { name: '5 分钟', exact: true }).click()
  await page.getByRole('button', { name: '开始下一轮' }).click()
  await expect(page.getByText('专注中', { exact: true })).toBeVisible()
  await expect(page.getByText('本轮约 5 分钟')).toBeVisible()
  await expect(page.getByText('第 2 轮')).toBeVisible()
  const history = await request.get(`${gateway}/api/v1/children/${fixture.childId}/tasks/${taskId}/focus-sessions`, {
    headers: { authorization: `Bearer ${fixture.token}` },
  })
  const result = await history.json()
  expect(result.sessionCount).toBe(2)
  expect(result.items.map((item: { state: string }) => item.state).sort()).toEqual(['FINISHED', 'RUNNING'])
})

test('FOCUS-08：到时断网后重新打开，先补报结束再开始新一轮', async ({ page, request }) => {
  const fixture = await makeFixture(request, 'roundretry')
  await signIn(page, fixture)
  const created = await request.post(`${gateway}/api/v1/children/${fixture.childId}/tasks`, {
    headers: { authorization: `Bearer ${fixture.token}` },
    data: { title: '断网续接任务', subject: 'MATH', estimatedMinutes: 10 },
  })
  expect(created.status()).toBe(201)
  const { taskId } = await created.json()
  let accelerate = true
  await page.route('**/api/v1/children/*/tasks/*/focus-sessions', async (route) => {
    const response = await route.fetch()
    if (route.request().method() === 'POST' && accelerate && response.ok()) {
      accelerate = false
      const body = await response.json()
      await route.fulfill({ response, json: { ...body, focusDurationSec: 600 } })
      return
    }
    await route.fulfill({ response })
  })
  const finishPattern = '**/focus-sessions/*/finish'
  await page.route(finishPattern, (route) => route.abort('failed'))
  page.on('dialog', (dialog) => void dialog.dismiss())
  await page.goto('/')
  await page.getByRole('button', { name: '断网续接任务', exact: true }).click()
  await page.getByRole('button', { name: '开始专注', exact: true }).click()
  const storageKey = `learna.focusFinish.${fixture.childId}.${taskId}`
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), storageKey)).not.toBeNull()
  await page.reload()
  await page.unroute(finishPattern)
  await page.getByRole('button', { name: '开始专注', exact: true }).click()
  await expect(page.getByText('专注中', { exact: true })).toBeVisible()
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), storageKey)).toBeNull()
  const history = await request.get(`${gateway}/api/v1/children/${fixture.childId}/tasks/${taskId}/focus-sessions`, {
    headers: { authorization: `Bearer ${fixture.token}` },
  })
  const result = await history.json()
  expect(result.items.map((item: { state: string }) => item.state).sort()).toEqual(['FINISHED', 'RUNNING'])
})

test('FOCUS-03：取消选择与休息不创建新一轮，稍后可以继续', async ({ page, request }) => {
  const fixture = await makeFixture(request, 'roundrest')
  await signIn(page, fixture)
  const created = await request.post(`${gateway}/api/v1/children/${fixture.childId}/tasks`, {
    headers: { authorization: `Bearer ${fixture.token}` },
    data: { title: '休息后继续任务', subject: 'MATH', estimatedMinutes: 10 },
  })
  expect(created.status()).toBe(201)
  const { taskId } = await created.json()
  let accelerate = true
  await page.route('**/api/v1/children/*/tasks/*/focus-sessions', async (route) => {
    const response = await route.fetch()
    if (route.request().method() === 'POST' && accelerate && response.ok()) {
      accelerate = false
      const body = await response.json()
      await route.fulfill({ response, json: { ...body, focusDurationSec: 600 } })
      return
    }
    await route.fulfill({ response })
  })
  await page.goto('/')
  await page.getByRole('button', { name: '休息后继续任务', exact: true }).click()
  await page.getByRole('button', { name: '开始专注', exact: true }).click()
  await expect(page.getByText('这一轮专注结束啦，任务做完了吗？')).toBeVisible()
  await page.getByRole('button', { name: '还没做完，继续专注' }).click()
  await page.getByRole('button', { name: '取消', exact: true }).click()
  await page.getByRole('button', { name: '先休息一下' }).click()
  const historyPath = `${gateway}/api/v1/children/${fixture.childId}/tasks/${taskId}/focus-sessions`
  const headers = { authorization: `Bearer ${fixture.token}` }
  expect((await (await request.get(historyPath, { headers })).json()).sessionCount).toBe(1)
  await page.getByRole('button', { name: '开始专注', exact: true }).click()
  await expect(page.getByText('专注中', { exact: true })).toBeVisible()
  expect((await (await request.get(historyPath, { headers })).json()).sessionCount).toBe(2)
})

test('FOCUS-04：本轮到时后做完任务，沿用可选检查', async ({ page, request }) => {
  const fixture = await makeFixture(request, 'rounddone')
  await signIn(page, fixture)
  const created = await request.post(`${gateway}/api/v1/children/${fixture.childId}/tasks`, {
    headers: { authorization: `Bearer ${fixture.token}` },
    data: { title: '本轮完成任务', subject: 'MATH', estimatedMinutes: 10 },
  })
  expect(created.status()).toBe(201)
  const { taskId } = await created.json()
  await page.route('**/api/v1/children/*/tasks/*/focus-sessions', async (route) => {
    const response = await route.fetch()
    if (route.request().method() === 'POST' && response.ok()) {
      const body = await response.json()
      await route.fulfill({ response, json: { ...body, focusDurationSec: 600 } })
      return
    }
    await route.fulfill({ response })
  })
  await page.goto('/')
  await page.getByRole('button', { name: '本轮完成任务', exact: true }).click()
  await page.getByRole('button', { name: '开始专注', exact: true }).click()
  await expect(page.getByText('这一轮专注结束啦，任务做完了吗？')).toBeVisible()
  await page.getByRole('button', { name: '做完了', exact: true }).click()
  await expect(page.getByText('这一件，完成啦！', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '不用检查，回到今日' })).toBeVisible()
  const history = await request.get(`${gateway}/api/v1/children/${fixture.childId}/tasks/${taskId}/focus-sessions`, {
    headers: { authorization: `Bearer ${fixture.token}` },
  })
  const result = await history.json()
  expect(result.sessionCount).toBe(1)
  expect(result.items[0].state).toBe('FINISHED')
})

test('FOCUS-07：长期任务按上海日期查看今日与历史记录', async ({ page, request }) => {
  const fixture = await makeFixture(request, 'rounddaily')
  await signIn(page, fixture)
  const headers = { authorization: `Bearer ${fixture.token}` }
  const created = await request.post(`${gateway}/api/v1/children/${fixture.childId}/tasks`, {
    headers,
    data: { title: '每日专注记录', subject: 'MATH', type: 'DAILY', estimatedMinutes: 10 },
  })
  expect(created.status()).toBe(201)
  const { taskId } = await created.json()
  const path = `${gateway}/api/v1/children/${fixture.childId}/tasks/${taskId}/focus-sessions`
  const started = await request.post(path, { headers, data: { deviceId: 'daily-history-test', plannedMinutes: 10 } })
  expect(started.status()).toBe(201)
  const { sessionId } = await started.json()
  expect((await request.patch(`${path}/${sessionId}/finish`, { headers, data: { seq: 2 } })).status()).toBe(200)
  await page.goto('/')
  await page.getByRole('button', { name: '每日专注记录', exact: true }).click()
  await expect(page.getByText(/今天专注 .* · 共 1 轮/)).toBeVisible()
  await page.getByRole('button', { name: '查看专注记录' }).click()
  await page.getByRole('button', { name: '前一天' }).click()
  await expect(page.getByText(/专注 .* · 共 0 轮/)).toBeVisible()
  await page.getByRole('button', { name: '后一天' }).click()
  await expect(page.getByText(/今天专注 .* · 共 1 轮/)).toBeVisible()
})

test('FOCUS-08：提前离开时断网，重进先按离开时刻收口', async ({ page, request }) => {
  const fixture = await makeFixture(request, 'roundleave')
  await signIn(page, fixture)
  const created = await request.post(`${gateway}/api/v1/children/${fixture.childId}/tasks`, {
    headers: { authorization: `Bearer ${fixture.token}` },
    data: { title: '离开后继续任务', subject: 'MATH', estimatedMinutes: 10 },
  })
  expect(created.status()).toBe(201)
  const { taskId } = await created.json()
  const path = `${gateway}/api/v1/children/${fixture.childId}/tasks/${taskId}/focus-sessions`
  await page.goto('/')
  await page.getByRole('button', { name: '离开后继续任务', exact: true }).click()
  await page.getByRole('button', { name: '开始专注', exact: true }).click()
  await expect(page.getByText('专注中', { exact: true })).toBeVisible()
  await page.route('**/focus-sessions/*/finish', (route) => route.abort('failed'))
  await page.getByRole('button', { name: '返回', exact: true }).click()
  const key = `learna.focusFinish.${fixture.childId}.${taskId}`
  await expect.poll(() => page.evaluate((storageKey) => localStorage.getItem(storageKey), key)).not.toBeNull()
  await page.unroute('**/focus-sessions/*/finish')
  await page.getByRole('button', { name: '离开后继续任务', exact: true }).click()
  await page.getByRole('button', { name: '开始专注', exact: true }).click()
  await expect(page.getByText('专注中', { exact: true })).toBeVisible()
  await expect.poll(() => page.evaluate((storageKey) => localStorage.getItem(storageKey), key)).toBeNull()
  const history = await request.get(path, { headers: { authorization: `Bearer ${fixture.token}` } })
  const result = await history.json()
  expect(result.sessionCount).toBe(2)
  expect(result.items.map((item: { state: string }) => item.state).sort()).toEqual(['FINISHED', 'RUNNING'])
})

test('BUG-002：回到前台立即续租一次，不等下一个 30 秒心跳', async ({ page, request }) => {
  const fixture = await makeFixture(request, 's3foreground')
  await signIn(page, fixture)
  await request.post(`${gateway}/api/v1/children/${fixture.childId}/tasks`, {
    headers: { authorization: `Bearer ${fixture.token}` },
    data: { title: '回前台续租', subject: 'MATH', estimatedMinutes: 20 },
  })

  const heartbeats: number[] = []
  await page.route('**/api/v1/children/*/tasks/*/occupancy/heartbeat', async (route) => {
    heartbeats.push(Date.now())
    await route.continue()
  })
  await page.goto('/')
  await page.getByRole('button', { name: '回前台续租', exact: true }).click()
  await page.getByRole('button', { name: '开始专注', exact: true }).click()
  await expect(page.getByText('专注中', { exact: true })).toBeVisible()

  // 模拟切后台再回来。RN Web 的 AppState 监听 document.visibilitychange：
  // 改写可见性属性并派发同一事件，走的就是 App 真实的 AppState 回调路径。
  const setVisibility = async (state: 'hidden' | 'visible') => {
    await page.evaluate((next) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => next })
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => next === 'hidden' })
      document.dispatchEvent(new Event('visibilitychange'))
    }, state)
  }
  const before = heartbeats.length
  await setVisibility('hidden')
  await expect(page.getByText('已暂停', { exact: true })).toBeVisible({ timeout: 5_000 })
  // 回到前台的那一刻就应该补发心跳，而不是等下一个 30 秒定时器。
  const returnedAt = Date.now()
  await setVisibility('visible')
  await expect.poll(() => heartbeats.length, { timeout: 5_000 }).toBe(before + 1)
  expect(heartbeats[before]! - returnedAt).toBeLessThan(5_000)
})

test('BUG-002：别的设备真的在专注时不自动越过，任务保持未完成', async ({ page, request }) => {
  const fixture = await makeFixture(request, 's3occupied')
  await signIn(page, fixture)
  const created = await request.post(`${gateway}/api/v1/children/${fixture.childId}/tasks`, {
    headers: { authorization: `Bearer ${fixture.token}` },
    data: { title: '他设备占用', subject: 'MATH', estimatedMinutes: 20 },
  })
  expect(created.status()).toBe(201)

  await page.goto('/')
  await page.getByRole('button', { name: '他设备占用', exact: true }).click()
  // 不开专注，直接完成；服务端被模拟成「另一台设备正持有占用」。
  let attempts = 0
  await page.route('**/api/v1/children/*/tasks/*/complete', async (route) => {
    attempts += 1
    await route.fulfill({
      status: 409,
      contentType: 'application/json',
      headers: { 'content-type': 'application/problem+json' },
      json: { type: 'TASK_OCCUPIED', title: '任务正在另一台设备使用', status: 409, detail: '任务正在另一台设备使用', traceId: 'e2e' },
    })
  })
  await page.getByRole('button', { name: '完成这项作业', exact: true }).click()
  // 别的设备真的在专注：不能自动越过——只请求一次、不带凭据重发也不会发生，任务仍未完成。
  // （报错文案走原生 Alert，Web 端不产生浏览器弹窗，故这里只断言请求与状态。）
  await expect.poll(() => attempts).toBe(1)
  await page.waitForTimeout(1500)
  expect(attempts).toBe(1)
  await expect(page.getByRole('button', { name: '完成这项作业', exact: true })).toBeVisible()
  await expect(page.getByText('这一件，完成啦！', { exact: true })).toHaveCount(0)
  const today = await request.get(`${gateway}/api/v1/children/${fixture.childId}/tasks/today`, {
    headers: { authorization: `Bearer ${fixture.token}` },
  })
  expect((await today.json()).done).toHaveLength(0)
})
