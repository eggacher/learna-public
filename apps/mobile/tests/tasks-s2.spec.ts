/** S2 任务真实链路：创建、完成、移除及失败反馈。 */
import { test, expect } from '@playwright/test'

const gateway = process.env.EXPO_PUBLIC_API_BASE_URL ?? 'http://localhost:3000'

test('没有孩子档案时，引导创建档案后再安排任务', async ({ page, request }) => {
  const account = await request.post(`${gateway}/api/v1/auth/register`, { data: { username: `$empty_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`, password: 'test-password-123' } })
  const tokens = await account.json()
  await page.addInitScript(({ access, refresh, localGateway }) => {
    const nativeFetch = window.fetch.bind(window)
    window.fetch = (input, init) => {
      if (typeof input === 'string' && /^https?:/.test(input)) {
        const url = new URL(input)
        if (url.pathname.startsWith('/api/v1/')) return nativeFetch(localGateway + url.pathname + url.search, init)
      }
      return nativeFetch(input, init)
    }
    localStorage.setItem('learna.accessToken', access)
    localStorage.setItem('learna.refreshToken', refresh)
  }, { access: tokens.accessToken, refresh: tokens.refreshToken, localGateway: gateway })
  await page.goto('/')
  await page.getByRole('button', { name: '新建任务', exact: true }).click()
  await expect(page.getByText('先创建孩子档案，再安排任务。', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '前往孩子档案', exact: true }).click()
  await expect(page.getByRole('button', { name: '添加孩子档案', exact: true })).toBeVisible()
})

test('每日任务从勾选创建到今日打卡使用真实后端', async ({ page, request }) => {
  const account = await request.post(`${gateway}/api/v1/auth/register`, { data: { username: `$daily_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`, password: 'test-password-123' } })
  const tokens = await account.json()
  const headers = { authorization: `Bearer ${tokens.accessToken}` }
  const childResponse = await request.post(`${gateway}/api/v1/children`, { headers, data: { nickname: '每日打卡测试', gradeLevel: 'GRADE_4' } })
  const child = await childResponse.json()
  await page.addInitScript(({ access, refresh, localGateway }) => {
    const nativeFetch = window.fetch.bind(window)
    window.fetch = (input, init) => {
      if (typeof input === 'string' && /^https?:/.test(input)) {
        const url = new URL(input)
        if (url.pathname.startsWith('/api/v1/')) return nativeFetch(localGateway + url.pathname + url.search, init)
      }
      return nativeFetch(input, init)
    }
    localStorage.setItem('learna.accessToken', access)
    localStorage.setItem('learna.refreshToken', refresh)
  }, { access: tokens.accessToken, refresh: tokens.refreshToken, localGateway: gateway })
  await page.goto('/')
  await page.getByRole('button', { name: '新建任务', exact: true }).click()
  const checkbox = page.getByRole('checkbox', { name: '每日打卡', exact: true })
  await expect(checkbox).not.toBeChecked()
  await checkbox.click()
  await expect(checkbox).toBeChecked()
  await expect(page.getByText('不设结束日期。每天完成一次，不补打卡；删除任务后不再出现。', { exact: true })).toBeVisible()
  await page.getByPlaceholder('例如：完成数学练习册第 12 页').fill('每日阅读测试')
  await page.getByRole('button', { name: '保存任务', exact: true }).click()
  await page.getByRole('button', { name: '每日阅读测试', exact: true }).click()
  await page.getByRole('button', { name: '完成今天的打卡', exact: true }).click()
  await expect(page.getByText('这一件，完成啦！', { exact: true })).toBeVisible()
  const result = await request.get(`${gateway}/api/v1/children/${child.childId}/tasks/today`, { headers })
  const tasks = await result.json()
  expect(tasks.daily).toHaveLength(0)
  expect(tasks.done).toHaveLength(1)
  expect(tasks.done[0]).toMatchObject({ title: '每日阅读测试', type: 'DAILY', status: 'DONE', planDate: null })
})

test('真实档案创建任务、完成与移除', async ({ page, request }) => {
  const account = await request.post(`${gateway}/api/v1/auth/register`, {
    data: { username: `s2ui_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`, password: 'test-password-123' },
  })
  expect(account.status()).toBe(201)
  const tokens = await account.json()
  const child = await request.post(`${gateway}/api/v1/children`, {
    headers: { authorization: `Bearer ${tokens.accessToken}` },
    data: { nickname: '任务测试孩子', gradeLevel: 'GRADE_4' },
  })
  expect(child.status()).toBe(201)
  const childData = await child.json()
  await page.addInitScript(({ access, refresh, localGateway }) => {
    const nativeFetch = window.fetch.bind(window)
    // Expo 的本机配置可能指向其他网关；测试只把业务 API 导向隔离的本地服务。
    window.fetch = (input, init) => {
      if (typeof input === 'string' && /^https?:/.test(input)) {
        const url = new URL(input)
        if (url.pathname.startsWith('/api/v1/')) return nativeFetch(localGateway + url.pathname + url.search, init)
      }
      return nativeFetch(input, init)
    }
    localStorage.setItem('learna.accessToken', access)
    localStorage.setItem('learna.refreshToken', refresh)
  }, { access: tokens.accessToken, refresh: tokens.refreshToken, localGateway: gateway })
  await page.goto('/')
  await page.getByRole('button', { name: '新建任务', exact: true }).click()
  await page.getByPlaceholder('例如：完成数学练习册第 12 页').fill('浏览器完成任务')
  await page.getByLabel('提醒时间', { exact: true }).fill('25:00')
  await page.getByRole('button', { name: '保存任务', exact: true }).click()
  await expect(page.getByText('提醒时间请填写为 24 小时制，例如 19:30。', { exact: true })).toBeVisible()
  await page.getByLabel('提醒时间', { exact: true }).fill('19:30')
  const blockSave = async (route: import('@playwright/test').Route) => {
    if (route.request().method() === 'POST') await route.abort('internetdisconnected')
    else await route.continue()
  }
  await page.route('**/api/v1/children/*/tasks', blockSave)
  await page.getByRole('button', { name: '保存任务', exact: true }).click()
  await expect(page.getByText('网络丢失了，请检查网络后重试。', { exact: true })).toBeVisible()
  await expect(page.getByPlaceholder('例如：完成数学练习册第 12 页')).toBeVisible()
  await page.unroute('**/api/v1/children/*/tasks', blockSave)
  await page.getByRole('button', { name: '保存任务', exact: true }).click()
  await expect(page.getByRole('button', { name: '浏览器完成任务', exact: true })).toBeVisible()
  const tasksAfterCreate = await request.get(`${gateway}/api/v1/children/${childData.childId}/tasks/today`, { headers: { authorization: `Bearer ${tokens.accessToken}` } })
  const savedTask = (await tasksAfterCreate.json()).today[0]
  expect(savedTask.estimatedMinutes).toBe(20)
  expect(savedTask.reminderTime).toBe('19:30')
  const occupancyPath = `${gateway}/api/v1/children/${childData.childId}/tasks/${savedTask.taskId}/occupancy`
  const locked = await request.post(occupancyPath, { headers: { authorization: `Bearer ${tokens.accessToken}` }, data: { deviceId: 'lost-device' } })
  expect(locked.status()).toBe(200)
  await page.getByRole('button', { name: '浏览器完成任务', exact: true }).click()
  page.on('dialog', (dialog) => dialog.accept())
  // 冲突在开始专注时才出现；确认后自动续接并由当前设备重新占用。
  await page.getByRole('button', { name: '开始专注', exact: true }).click()
  await expect(page.getByText('任务正在另一台设备专注', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '解除并继续', exact: true }).click()
  await expect.poll(async () => {
    const occupancy = (await (await request.get(occupancyPath, { headers: { authorization: `Bearer ${tokens.accessToken}` } })).json()).occupancy
    return Boolean(occupancy && occupancy.deviceId !== 'lost-device')
  }).toBe(true)
  await expect(page.getByText('专注中', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '完成这项作业', exact: true }).click()
  await expect(page.getByText('这一件，完成啦！', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '不用检查，回到今日', exact: true }).click()
  await page.getByRole('button', { name: '新建任务', exact: true }).click()
  await page.getByPlaceholder('例如：完成数学练习册第 12 页').fill('浏览器移除任务')
  await page.getByRole('button', { name: '保存任务', exact: true }).click()
  await page.getByRole('button', { name: '浏览器移除任务', exact: true }).click()
  await page.getByRole('button', { name: '移除任务', exact: true }).click()
  await page.getByRole('button', { name: '确认移除', exact: true }).click()
  await expect(page.getByRole('button', { name: '浏览器移除任务', exact: true })).toHaveCount(0)
})

test('拍照草稿修改、删除、补充后才创建任务', async ({ page, request }) => {
  const account = await request.post(`${gateway}/api/v1/auth/register`, {
    data: { username: `$photo_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`, password: 'test-password-123' },
  })
  expect(account.status()).toBe(201)
  const tokens = await account.json()
  const headers = { authorization: `Bearer ${tokens.accessToken}` }
  const childResponse = await request.post(`${gateway}/api/v1/children`, {
    headers, data: { nickname: '拍照测试', gradeLevel: 'GRADE_4' },
  })
  expect(childResponse.status()).toBe(201)
  const child = await childResponse.json()
  await page.addInitScript(({ access, refresh, localGateway }) => {
    const nativeFetch = window.fetch.bind(window)
    // Expo 的本机配置可能指向其他网关；测试只把业务 API 导向隔离的本地服务。
    window.fetch = (input, init) => {
      if (typeof input === 'string' && /^https?:/.test(input)) {
        const url = new URL(input)
        if (url.pathname.startsWith('/api/v1/')) return nativeFetch(localGateway + url.pathname + url.search, init)
      }
      return nativeFetch(input, init)
    }
    localStorage.setItem('learna.accessToken', access)
    localStorage.setItem('learna.refreshToken', refresh)
  }, { access: tokens.accessToken, refresh: tokens.refreshToken, localGateway: gateway })
  let photoAttempts = 0
  let expiredAuthorization = ''
  await page.route('**/api/v1/children/*/tasks/photo-draft', async (route) => {
    if (++photoAttempts === 1) {
      const upload = route.request().postDataBuffer()
      expect(upload).not.toBeNull()
      const bytes = upload!
      let imageSize: { width: number; height: number } | undefined
      for (let i = 0; i < bytes.length - 9; i++) {
        // JPEG 的 SOF0/SOF2 段含图像宽高；检查上传结果而不是只检查原图尺寸。
        if (bytes[i] === 0xff && (bytes[i + 1] === 0xc0 || bytes[i + 1] === 0xc2)) {
          imageSize = { height: bytes[i + 5] * 256 + bytes[i + 6], width: bytes[i + 7] * 256 + bytes[i + 8] }
          break
        }
      }
      expect(imageSize).toEqual({ width: 1541, height: 2048 })
      await route.fulfill({ status: 413, contentType: 'application/problem+json', body: JSON.stringify({ type: 'HTTP_ERROR', title: 'Payload Too Large', status: 413 }) })
      return
    }
    if (photoAttempts === 2) {
      expiredAuthorization = route.request().headers().authorization
      await route.fulfill({ status: 401, contentType: 'application/problem+json', body: JSON.stringify({ type: 'AUTH_INVALID_TOKEN', title: 'Unauthorized', status: 401 }) })
      return
    }
    if (photoAttempts === 3) {
      expect(route.request().headers().authorization).not.toBe(expiredAuthorization)
      expect(route.request().headers()['content-type']).toContain('multipart/form-data')
      expect(route.request().postDataBuffer()!.length).toBeGreaterThan(200)
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: [
      { title: '原始数学', subject: 'MATH' }, { title: '误识别', subject: 'ENGLISH' },
    ] }) })
  })
  await page.goto('/')
  await page.getByRole('button', { name: '新建任务', exact: true }).click()
  await page.getByRole('button', { name: '拍照添加任务', exact: true }).click()
  const chooserPromise = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: '拍摄作业清单', exact: true }).click()
  const chooser = await chooserPromise
  await chooser.setFiles('previews/secondary-pages-tablet.png')
  await expect(page.getByText('图片超过 2.5 MB，请重新选择或拍摄后重试。', { exact: true })).toBeVisible()
  const retryChooserPromise = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: '从相册选择', exact: true }).click()
  await (await retryChooserPromise).setFiles('assets/favicon.png')
  await expect(page.getByText('核对识别结果', { exact: true })).toBeVisible()
  expect(photoAttempts).toBe(3)
  const path = `${gateway}/api/v1/children/${child.childId}/tasks/today`
  const before = await request.get(path, { headers })
  expect((await before.json()).today).toHaveLength(0)
  await page.getByRole('button', { name: '返回', exact: true }).click()
  await page.getByRole('button', { name: '拍照添加任务', exact: true }).click()
  await expect(page.getByText('核对识别结果', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '拍摄作业清单', exact: true })).toBeVisible()
  expect((await (await request.get(path, { headers })).json()).today).toHaveLength(0)
  const newChooserPromise = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: '拍摄作业清单', exact: true }).click()
  await (await newChooserPromise).setFiles('assets/favicon.png')
  await expect(page.getByText('核对识别结果', { exact: true })).toBeVisible()
  await page.getByLabel('任务 1', { exact: true }).fill('更正数学')
  await page.getByRole('button', { name: '任务 1 预计用时 15 分钟', exact: true }).click()
  await page.getByRole('button', { name: '删除', exact: true }).nth(1).click()
  await page.getByRole('button', { name: '补充一项', exact: true }).click()
  await page.getByLabel('任务 2', { exact: true }).fill('补充英语')
  await page.getByRole('button', { name: '英语', exact: true }).nth(1).click()
  await page.getByRole('button', { name: '任务 2 预计用时 30 分钟', exact: true }).click()
  // BUG-001：学科按钮有十个，窄屏必须换行——最末的「生物/其他」和「删除」都要留在视口内可点。
  for (const name of ['生物', '其他', '删除']) {
    const control = page.getByRole('button', { name, exact: true }).last()
    await expect(control).toBeInViewport({ ratio: 1 })
    await expect(control).toBeEnabled()
  }
  await page.getByRole('button', { name: '生物', exact: true }).nth(1).click()
  let interrupted = false
  await page.route('**/api/v1/children/*/tasks/from-photo', async (route) => {
    if (!interrupted && route.request().method() === 'POST') {
      interrupted = true
      // 模拟服务端已提交但响应丢失；重试必须使用原请求键。
      await route.fetch()
      await route.abort('internetdisconnected')
    } else {
      await route.continue()
    }
  })
  await page.getByRole('button', { name: '确认创建任务', exact: true }).click()
  await expect(page.getByText('网络丢失了，请检查网络后重试。', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '确认创建任务', exact: true }).click()
  // 宽屏下新建页的主列表在过渡期仍挂在 DOM 里，按可见元素断言落地的今日列表。
  await expect(page.getByText('更正数学', { exact: true }).filter({ visible: true })).toBeVisible()
  await expect(page.getByText('补充英语', { exact: true }).filter({ visible: true })).toBeVisible()
  const after = await request.get(path, { headers })
  const todayTasks = (await after.json()).today
  expect(todayTasks).toHaveLength(2)
  const mathTask = todayTasks.find((task: { title: string }) => task.title === '更正数学')
  const englishTask = todayTasks.find((task: { title: string }) => task.title === '补充英语')
  expect(mathTask?.estimatedMinutes).toBe(15)
  expect(englishTask?.estimatedMinutes).toBe(30)
  // 在拍照核对页把任务 2 改成生物：必须原样落库为 BIOLOGY，不能静默变成英语。
  expect(todayTasks.find((task: { title: string }) => task.title === '补充英语')?.subject).toBe('BIOLOGY')
})

test('切换孩子时旧列表晚返回也不能覆盖新孩子任务', async ({ page, request }) => {
  const account = await request.post(`${gateway}/api/v1/auth/register`, { data: { username: `$race_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`, password: 'test-password-123' } })
  const tokens = await account.json()
  const headers = { authorization: `Bearer ${tokens.accessToken}` }
  const firstResponse = await request.post(`${gateway}/api/v1/children`, { headers, data: { nickname: '先到孩子', gradeLevel: 'GRADE_4' } })
  const secondResponse = await request.post(`${gateway}/api/v1/children`, { headers, data: { nickname: '后来孩子', gradeLevel: 'GRADE_4' } })
  const first = await firstResponse.json()
  const second = await secondResponse.json()
  for (const [child, title] of [[first, '先到任务'], [second, '后来任务']] as const) {
    const result = await request.post(`${gateway}/api/v1/children/${child.childId}/tasks`, { headers, data: { title, subject: 'MATH' } })
    expect(result.status()).toBe(201)
  }
  await page.addInitScript(({ access, refresh, localGateway }) => {
    const nativeFetch = window.fetch.bind(window)
    window.fetch = (input, init) => {
      if (typeof input === 'string' && /^https?:/.test(input)) {
        const url = new URL(input)
        if (url.pathname.startsWith('/api/v1/')) return nativeFetch(localGateway + url.pathname + url.search, init)
      }
      return nativeFetch(input, init)
    }
    localStorage.setItem('learna.accessToken', access)
    localStorage.setItem('learna.refreshToken', refresh)
  }, { access: tokens.accessToken, refresh: tokens.refreshToken, localGateway: gateway })
  let release: (() => void) | undefined
  const delayed = new Promise<void>((resolve) => { release = resolve })
  let started: (() => void) | undefined
  const oldStarted = new Promise<void>((resolve) => { started = resolve })
  await page.route(`**/api/v1/children/${first.childId}/tasks/today`, async (route) => {
    const response = await route.fetch()
    started?.()
    await delayed
    await route.fulfill({ response })
  })
  await page.goto('/')
  await oldStarted
  await page.getByRole('button', { name: '切换孩子档案', exact: true }).click()
  await page.getByRole('button', { name: '后来孩子 · 四年级', exact: true }).click()
  await page.getByRole('tab', { name: /今日/ }).click()
  await expect(page.getByText('后来任务', { exact: true })).toBeVisible()
  release?.()
  await expect(page.getByText('先到任务', { exact: true })).toHaveCount(0)
  await expect(page.getByText('后来任务', { exact: true })).toBeVisible()
})

test('退出并切换账号后，旧账号迟到的任务不能显示', async ({ page, request }) => {
  const suffix = Date.now().toString(36)
  const password = 'test-password-123'
  const accounts = []
  for (const username of [`old_${suffix}`, `new_${suffix}`]) {
    const account = await request.post(`${gateway}/api/v1/auth/register`, { data: { username, password } })
    expect(account.status()).toBe(201)
    const tokens = await account.json()
    const headers = { authorization: `Bearer ${tokens.accessToken}` }
    const childResponse = await request.post(`${gateway}/api/v1/children`, { headers, data: { nickname: username, gradeLevel: 'GRADE_4' } })
    expect(childResponse.status()).toBe(201)
    const child = await childResponse.json()
    const title = username.startsWith('old_') ? '旧账号任务' : '新账号任务'
    expect((await request.post(`${gateway}/api/v1/children/${child.childId}/tasks`, { headers, data: { title, subject: 'MATH' } })).status()).toBe(201)
    accounts.push({ username, tokens, child })
  }
  await page.addInitScript(({ access, refresh, localGateway }) => {
    const nativeFetch = window.fetch.bind(window)
    window.fetch = (input, init) => {
      if (typeof input === 'string' && /^https?:/.test(input)) {
        const url = new URL(input)
        if (url.pathname.startsWith('/api/v1/')) return nativeFetch(localGateway + url.pathname + url.search, init)
      }
      return nativeFetch(input, init)
    }
    localStorage.setItem('learna.accessToken', access)
    localStorage.setItem('learna.refreshToken', refresh)
  }, { access: accounts[0].tokens.accessToken, refresh: accounts[0].tokens.refreshToken, localGateway: gateway })
  let release: (() => void) | undefined
  const delayed = new Promise<void>((resolve) => { release = resolve })
  let started: (() => void) | undefined
  const oldStarted = new Promise<void>((resolve) => { started = resolve })
  let finished: (() => void) | undefined
  const oldFinished = new Promise<void>((resolve) => { finished = resolve })
  await page.route(`**/api/v1/children/${accounts[0].child.childId}/tasks/today`, async (route) => {
    const response = await route.fetch()
    started?.()
    await delayed
    await route.fulfill({ response })
    finished?.()
  })
  await page.goto('/')
  await oldStarted
  await page.getByRole('tab', { name: /我的/ }).click()
  await page.getByRole('button', { name: '退出登录', exact: true }).click()
  await page.getByRole('button', { name: '退出', exact: true }).click()
  await page.getByLabel('用户名', { exact: true }).fill(accounts[1].username)
  await page.getByLabel('密码', { exact: true }).fill(password)
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await expect(page.getByRole('button', { name: '新账号任务', exact: true })).toBeVisible()
  release?.()
  await oldFinished
  await expect(page.getByText('旧账号任务', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '新账号任务', exact: true })).toBeVisible()
})

test('延期状态以服务端上海日期为准，并排在新任务之前', async ({ page, request }) => {
  const account = await request.post(`${gateway}/api/v1/auth/register`, { data: { username: `$date_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`, password: 'test-password-123' } })
  const tokens = await account.json()
  const childResponse = await request.post(`${gateway}/api/v1/children`, {
    headers: { authorization: `Bearer ${tokens.accessToken}` },
    data: { nickname: '跨时区测试', gradeLevel: 'GRADE_4' },
  })
  const child = await childResponse.json()
  await page.addInitScript(({ access, refresh, localGateway }) => {
    const nativeFetch = window.fetch.bind(window)
    window.fetch = (input, init) => {
      if (typeof input === 'string' && /^https?:/.test(input)) {
        const url = new URL(input)
        if (url.pathname.startsWith('/api/v1/')) return nativeFetch(localGateway + url.pathname + url.search, init)
      }
      return nativeFetch(input, init)
    }
    localStorage.setItem('learna.accessToken', access)
    localStorage.setItem('learna.refreshToken', refresh)
  }, { access: tokens.accessToken, refresh: tokens.refreshToken, localGateway: gateway })
  await page.route(`**/api/v1/children/${child.childId}/tasks/today`, async (route) => {
    const common = { childId: child.childId, subject: 'MATH', type: 'REGULAR', estimatedMinutes: 20, reminderTime: null, createdAt: '2026-01-01T00:00:00Z' }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
      overdue: [{ ...common, taskId: 'overdue', title: '延期测试任务', status: 'OVERDUE_PENDING', planDate: '2099-01-01', completedAt: null }],
      today: [{ ...common, taskId: 'new', title: '当天测试任务', status: 'PENDING', planDate: '2000-01-01', completedAt: null }],
      daily: [],
      done: [{ ...common, taskId: 'done', title: '延期完成任务', status: 'OVERDUE_DONE', planDate: '2099-01-01', completedAt: '2026-01-01T00:00:00Z' }],
    }) })
  })
  await page.goto('/')
  const overdue = page.getByRole('button', { name: '延期测试任务', exact: true })
  const current = page.getByRole('button', { name: '当天测试任务', exact: true })
  await expect(overdue).toBeVisible()
  await expect(overdue).toHaveAttribute('aria-label', '延期测试任务')
  await expect(page.getByText('数学 · 20 分钟 · 延期任务', { exact: true })).toBeVisible()
  await expect(page.getByText('数学 · 已完成 · 延期完成', { exact: true })).toBeVisible()
  expect((await overdue.boundingBox())!.y).toBeLessThan((await current.boundingBox())!.y)
})

test('应用保持打开跨过上海零点时重新加载每日任务', async ({ page, request }) => {
  const account = await request.post(`${gateway}/api/v1/auth/register`, { data: { username: `$midnight_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`, password: 'test-password-123' } })
  const tokens = await account.json()
  const childResponse = await request.post(`${gateway}/api/v1/children`, {
    headers: { authorization: `Bearer ${tokens.accessToken}` },
    data: { nickname: '跨日测试', gradeLevel: 'GRADE_4' },
  })
  const child = await childResponse.json()
  await page.clock.install({ time: new Date('2026-01-01T15:59:50Z') })
  await page.addInitScript(({ access, refresh, localGateway }) => {
    const nativeFetch = window.fetch.bind(window)
    window.fetch = (input, init) => {
      if (typeof input === 'string' && /^https?:/.test(input)) {
        const url = new URL(input)
        if (url.pathname.startsWith('/api/v1/')) return nativeFetch(localGateway + url.pathname + url.search, init)
      }
      return nativeFetch(input, init)
    }
    localStorage.setItem('learna.accessToken', access)
    localStorage.setItem('learna.refreshToken', refresh)
  }, { access: tokens.accessToken, refresh: tokens.refreshToken, localGateway: gateway })
  let calls = 0
  await page.route(`**/api/v1/children/${child.childId}/tasks/today`, async (route) => {
    calls++
    const item = { taskId: 'daily', childId: child.childId, title: '每日练习', subject: 'MATH', type: 'DAILY', status: calls === 1 ? 'DONE' : 'PENDING', planDate: null, estimatedMinutes: 20, reminderTime: null, completedAt: calls === 1 ? '2026-01-01T15:00:00Z' : null, createdAt: '2026-01-01T00:00:00Z' }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ overdue: [], today: [], daily: calls === 1 ? [] : [item], done: calls === 1 ? [item] : [] }) })
  })
  await page.goto('/')
  await expect(page.getByText('数学 · 已完成', { exact: true })).toBeVisible()
  await page.clock.fastForward(30_000)
  await expect(page.getByText('数学 · 20 分钟 · 每日打卡', { exact: true })).toBeVisible()
  expect(calls).toBeGreaterThanOrEqual(2)
})
