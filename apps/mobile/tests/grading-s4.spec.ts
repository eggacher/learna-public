/** S4 检查页真实链路：历史报告进入、题框调整重检、申诉提交。 */
import { resolve } from 'node:path'
import { test, expect } from '@playwright/test'

const gateway = process.env.EXPO_PUBLIC_API_BASE_URL ?? 'http://localhost:3000'

/** 造一个孩子 + 一份真实报告（后端替身会把它批改完成）。 */
async function prepare(request: import('@playwright/test').APIRequestContext) {
  const account = await request.post(`${gateway}/api/v1/auth/register`, {
    data: { username: `check_${Date.now().toString(36)}`, password: 'test-password-123' },
  })
  const tokens = await account.json()
  const headers = { authorization: `Bearer ${tokens.accessToken}` }
  const child = await (
    await request.post(`${gateway}/api/v1/children`, {
      headers,
      data: { nickname: '检查页测试', gradeLevel: 'GRADE_4' },
    })
  ).json()
  return { tokens, childId: child.childId as string }
}

async function signIn(page: import('@playwright/test').Page, tokens: { accessToken: string; refreshToken: string }) {
  await page.addInitScript(
    ({ access, refresh, localGateway }) => {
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
    },
    { access: tokens.accessToken, refresh: tokens.refreshToken, localGateway: gateway },
  )
}

/** 在页面里画一张 640×860 的“作业页”并上传，返回报告 id。 */
async function seedReport(page: import('@playwright/test').Page, childId: string, dimensions = { width: 640, height: 860 }): Promise<string> {
  await page.goto('/')
  return page.evaluate(async ({ id, base, dimensions }) => {
    const canvas = document.createElement('canvas')
    canvas.width = dimensions.width
    canvas.height = dimensions.height
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, 640, 860)
    ctx.fillStyle = '#111111'
    ctx.font = '28px sans-serif'
    ;['3/4 + 1/4 = 1', '12 × 8 = 86', '7/8 - 3/8 = 1/2', '5/6 + 1/6 = ?'].forEach((line, index) => {
      ctx.fillText(line, 40, 120 + index * 160)
    })
    const blob = await new Promise<Blob>((resolve) => canvas.toBlob((value) => resolve(value!), 'image/png'))
    const form = new FormData()
    form.append('image', new File([blob], 'page.png', { type: 'image/png' }))
    // 页面内请求不经过 apiFetch，需要自己带上会话令牌。
    const auth = { authorization: `Bearer ${localStorage.getItem('learna.accessToken')}` }
    const upload = await fetch(`${base}/api/v1/children/${id}/grading-images`, {
      method: 'POST',
      headers: auth,
      body: form,
    })
    const image = await upload.json()
    const created = await fetch(`${base}/api/v1/children/${id}/grading-reports`, {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json', 'Idempotency-Key': `e2e-${Date.now()}` },
      body: JSON.stringify({ imageId: image.imageId, subject: 'MATH' }),
    })
    return (await created.json()).reportId as string
  }, { id: childId, base: gateway, dimensions })
}

test('上传时保留所选作业照片并按窗口排列', async ({ page, request }) => {
  const { tokens } = await prepare(request)
  await signIn(page, tokens)
  await page.goto('/check')

  let releaseUpload: () => void = () => {}
  const uploadBlocked = new Promise<void>((resolveUpload) => { releaseUpload = resolveUpload })
  await page.route('**/grading-images', async (route) => {
    if (route.request().method() === 'POST') {
      await uploadBlocked
    }
    await route.continue()
  })
  try {
    const chooserPromise = page.waitForEvent('filechooser')
    await page.getByRole('button', { name: '从相册选择', exact: true }).click()
    const chooser = await chooserPromise
    await chooser.setFiles(resolve(process.cwd(), '../../server/apps/grading/test/fixtures/page.png'))
    const photo = page.getByLabel('正在处理的作业照片')
    const status = page.getByText('正在上传这一页')
    await expect(photo).toBeVisible()
    await expect(status).toBeVisible()
    const photoBox = await photo.boundingBox()
    const statusBox = await status.boundingBox()
    expect(photoBox).not.toBeNull()
    expect(statusBox).not.toBeNull()
    if (page.viewportSize()!.width >= 1024) {
      expect(statusBox!.x).toBeGreaterThan(photoBox!.x + photoBox!.width)
    } else {
      expect(statusBox!.y).toBeGreaterThan(photoBox!.y + photoBox!.height)
    }
  } finally {
    releaseUpload()
  }
})

test('上传失败保留照片和重新拍入口', async ({ page, request }) => {
  const { tokens } = await prepare(request)
  await signIn(page, tokens)
  await page.goto('/check')
  await page.route('**/grading-images', async (route) => {
    if (route.request().method() === 'POST') {
      await route.fulfill({ status: 500, contentType: 'application/problem+json', body: JSON.stringify({ title: '上传失败' }) })
      return
    }
    await route.continue()
  })
  const chooserPromise = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: '从相册选择', exact: true }).click()
  const chooser = await chooserPromise
  await chooser.setFiles(resolve(process.cwd(), '../../server/apps/grading/test/fixtures/page.png'))
  await expect(page.getByLabel('未能处理的作业照片')).toBeVisible()
  await expect(page.getByText('没成功', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '重新拍', exact: true }).click()
  await expect(page.getByRole('button', { name: '从相册选择', exact: true })).toBeVisible()
})

test('历史报告失败时使用报告原图作为预览', async ({ page, request }) => {
  const { tokens, childId } = await prepare(request)
  await signIn(page, tokens)
  const reportId = await seedReport(page, childId)
  await expect.poll(async () => {
    const response = await request.get(`${gateway}/api/v1/children/${childId}/grading-reports/${reportId}`, {
      headers: { authorization: `Bearer ${tokens.accessToken}` },
    })
    return (await response.json()).status
  }, { timeout: 60_000 }).toBe('COMPLETED')
  await page.route(`**/grading-reports/${reportId}`, async (route) => {
    const response = await route.fetch()
    const report = await response.json()
    await route.fulfill({ response, json: { ...report, status: 'FAILED', failureCode: 'CORRECTION_FAILED', processedImageUrl: null } })
  })
  await page.goto('/check')
  await page.getByRole('button', { name: '看这份报告', exact: true }).first().click()
  await expect(page.getByLabel('未能处理的作业照片')).toBeVisible()
  await expect(page.getByText('图片处理失败了，重新拍一张会更快。')).toBeVisible()
})

test('检查首页在小平板横竖屏切换分栏并保留导航', async ({ page, request }) => {
  const { tokens } = await prepare(request)
  await signIn(page, tokens)
  await page.setViewportSize({ width: 1097, height: 686 })
  await page.goto('/check')
  const navigation = page.getByLabel('主导航', { exact: true })
  const capture = page.getByRole('button', { name: '拍一页作业', exact: true })
  const history = page.getByText('检查过的作业', { exact: true })
  await expect(navigation).toBeVisible()
  await expect(capture).toBeVisible()
  await expect.poll(async () => {
    const captureBox = await capture.boundingBox()
    const historyBox = await history.boundingBox()
    return captureBox && historyBox ? historyBox.x - captureBox.x - captureBox.width : -1
  }).toBeGreaterThan(0)

  await page.setViewportSize({ width: 686, height: 1097 })
  await expect(navigation).toBeVisible()
  // React Native 的尺寸订阅异步更新；等待布局稳定，不把旧横屏坐标当成竖屏结果。
  await expect.poll(async () => {
    const captureBox = await capture.boundingBox()
    const historyBox = await history.boundingBox()
    return captureBox && historyBox ? historyBox.y - captureBox.y - captureBox.height : -1
  }).toBeGreaterThan(0)
})

test('检查页从历史进入报告，逐题显示判定与解析', async ({ page, request }) => {
  const { tokens, childId } = await prepare(request)
  await signIn(page, tokens)
  await seedReport(page, childId)
  await page.goto('/check')

  await expect(page.getByText('检查过的作业', { exact: true })).toBeVisible()
  const capture = await page.getByRole('button', { name: '拍一页作业', exact: true }).boundingBox()
  const history = await page.getByText('检查过的作业', { exact: true }).boundingBox()
  expect(capture).not.toBeNull()
  expect(history).not.toBeNull()
  if (page.viewportSize()!.width >= 1024) {
    expect(history!.x).toBeGreaterThan(capture!.x + capture!.width)
  } else {
    expect(history!.y).toBeGreaterThan(capture!.y + capture!.height)
  }
  await page.getByRole('button', { name: '看这份报告', exact: true }).first().click()
  await expect(page.getByText('批改报告', { exact: true })).toBeVisible({ timeout: 60_000 })
  const correctBadge = page.getByText(/^正确 \d+$/)
  const wrongBadge = page.getByText(/^需订正 \d+$/)
  const pendingBadge = page.getByText(/^待确认 \d+$/)
  await expect(correctBadge).toBeVisible()
  await expect(wrongBadge).toBeVisible()
  await expect(pendingBadge).toBeVisible()
  await expect(correctBadge).toHaveCSS('color', 'rgb(31, 157, 107)')
  await expect(wrongBadge).toHaveCSS('color', 'rgb(224, 69, 58)')
  await expect(pendingBadge).toHaveCSS('color', 'rgb(183, 121, 31)')
  const retakeBox = await page.getByRole('button', { name: '再拍一页', exact: true }).boundingBox()
  const photoTitleBox = await page.getByText('作业照片', { exact: true }).boundingBox()
  expect(retakeBox).not.toBeNull()
  expect(photoTitleBox).not.toBeNull()
  expect(retakeBox!.y + retakeBox!.height).toBeLessThan(photoTitleBox!.y)
})

test('调整题框后只重检这一题并保留其他结论', async ({ page, request }) => {
  const { tokens, childId } = await prepare(request)
  const headers = { authorization: `Bearer ${tokens.accessToken}` }
  await signIn(page, tokens)
  const reportId = await seedReport(page, childId)
  // 等后端批改完成，拿到真实题框。
  await expect
    .poll(
      async () => {
        const response = await request.get(`${gateway}/api/v1/children/${childId}/grading-reports/${reportId}`, { headers })
        return (await response.json()).status
      },
      { timeout: 60_000 },
    )
    .toBe('COMPLETED')
  const before = await (
    await request.get(`${gateway}/api/v1/children/${childId}/grading-reports/${reportId}`, { headers })
  ).json()

  await page.goto('/check')
  await page.getByRole('button', { name: '看这份报告', exact: true }).first().click()
  await expect(page.getByText('批改报告', { exact: true })).toBeVisible({ timeout: 60_000 })

  await page.getByRole('button', { name: '选择第 2 题', exact: true }).click()
  await page.getByRole('button', { name: '题框不对，调整', exact: true }).first().click()
  await expect(page.getByRole('button', { name: '确认调整', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '确认调整', exact: true }).click()

  // 服务端该题版本号推进，其他题不动。
  await expect
    .poll(
      async () => {
        const response = await request.get(`${gateway}/api/v1/children/${childId}/grading-reports/${reportId}`, { headers })
        const body = await response.json()
        return `${body.status}:${body.frames[1].revision}`
      },
      { timeout: 60_000 },
    )
    .toMatch(/^COMPLETED:[2-9]$/)
  const after = await (
    await request.get(`${gateway}/api/v1/children/${childId}/grading-reports/${reportId}`, { headers })
  ).json()
  expect(after.frames[0].revision).toBe(before.frames[0].revision)
  await expect(page.getByText('第 2 题 / 共 4 题', { exact: true })).toBeVisible()
})

test('带说明提交前须填写线索，提交后题进入复核中', async ({ page, request }) => {
  const { tokens, childId } = await prepare(request)
  const headers = { authorization: `Bearer ${tokens.accessToken}` }
  await signIn(page, tokens)
  const reportId = await seedReport(page, childId)
  await expect
    .poll(
      async () => {
        const response = await request.get(`${gateway}/api/v1/children/${childId}/grading-reports/${reportId}`, { headers })
        const body = await response.json()
        return body.frames?.some((frame: { result: string }) => frame.result === 'WRONG') ?? false
      },
      { timeout: 60_000 },
    )
    .toBe(true)

  await page.goto('/check')
  await page.getByRole('button', { name: '看这份报告', exact: true }).first().click()
  await expect(page.getByText('批改报告', { exact: true })).toBeVisible({ timeout: 60_000 })

  await page.getByRole('button', { name: '选择第 2 题', exact: true }).click()
  await expect(page.getByRole('button', { name: '这题判错了', exact: true }).first()).toBeEnabled()
  await page.getByRole('button', { name: '补充情况说明（可选）', exact: true }).first().click()
  const submit = page.getByRole('button', { name: '带说明提交', exact: true })
  await expect(submit).toBeDisabled()
  const explanation = page.getByPlaceholder('告诉 AI 哪里判得不对，比如记法约定')
  await explanation.fill('孩子写的是 96')
  await page.getByRole('button', { name: '选题收录', exact: true }).click()
  await page.getByRole('button', { name: '返回报告', exact: true }).click()
  await expect(explanation).toHaveValue('孩子写的是 96')
  await expect(submit).toBeEnabled()
  await submit.click()

  await expect
    .poll(
      async () => {
        const response = await request.get(`${gateway}/api/v1/children/${childId}/grading-reports/${reportId}`, { headers })
        const body = await response.json()
        return body.frames.some((frame: { appealStatus: string }) => frame.appealStatus !== 'NONE')
      },
      { timeout: 60_000 },
    )
    .toBe(true)
})



test('点题框与下方题号切换同一题，只读切题不触发重检，按真实图比例叠框', async ({ page, request }) => {
  const { tokens, childId } = await prepare(request)
  await signIn(page, tokens)
  await seedReport(page, childId)
  await page.goto('/check')
  await page.getByRole('button', { name: '看这份报告', exact: true }).first().click()
  await expect(page.getByText('第 1 题 / 共 4 题', { exact: true })).toBeVisible({ timeout: 60_000 })
  const writes: string[] = []
  page.on('request', (request) => {
    if (/grading-reports/.test(request.url()) && request.method() !== 'GET') writes.push(request.url())
  })
  const secondBox = page.getByRole('button', { name: '题框 2：WRONG', exact: true })
  await expect(secondBox).toBeVisible()
  await secondBox.click()
  await expect(page.getByRole('button', { name: '选择第 2 题', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByText('第 2 题 / 共 4 题', { exact: true })).toBeVisible()
  await expect(page.getByText('第 1 题 / 共 4 题', { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: '选择第 4 题', exact: true }).click()
  await expect(page.getByRole('button', { name: '题框 4：UNDETERMINED', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByText('第 4 题 / 共 4 题', { exact: true })).toBeVisible()
  const geometry = await secondBox.evaluate((node) => {
    const rect = node.getBoundingClientRect()
    const parent = node.parentElement!.getBoundingClientRect()
    return { ratio: parent.width / parent.height, x: (rect.left - parent.left) / parent.width,
      y: (rect.top - parent.top) / parent.height, width: rect.width / parent.width }
  })
  expect(geometry.ratio).toBeCloseTo(640 / 860, 2)
  expect(geometry.x).toBeCloseTo(0.06, 2)
  expect(geometry.y).toBeCloseTo(0.32, 2)
  expect(geometry.width).toBeCloseTo(0.88, 2)
  await page.getByRole('button', { name: '选题收录', exact: true }).click()
  await secondBox.click()
  await expect(page.getByText('第 2 题 / 共 4 题', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '返回报告', exact: true })).toBeHidden()
  await page.getByRole('button', { name: '题框不对，调整', exact: true }).click()
  await expect(page.getByRole('button', { name: '选择第 2 题', exact: true })).toBeDisabled()
  await page.getByRole('button', { name: '取消', exact: true }).click()
  expect(writes).toEqual([])
})


test('平板横向照片按实际比例叠框，点框仍能切换详情', async ({ page, request }) => {
  await page.setViewportSize({ width: 1024, height: 768 })
  const { tokens, childId } = await prepare(request)
  await signIn(page, tokens)
  await seedReport(page, childId, { width: 1000, height: 500 })
  await page.goto('/check')
  await page.getByRole('button', { name: '看这份报告', exact: true }).first().click()
  const box = page.getByRole('button', { name: '题框 2：WRONG', exact: true })
  await expect(box).toBeVisible({ timeout: 60_000 })
  const ratio = await box.evaluate((node) => {
    const parent = node.parentElement!.getBoundingClientRect()
    return parent.width / parent.height
  })
  expect(ratio).toBeCloseTo(2, 2)
  await box.click()
  await expect(page.getByText('第 2 题 / 共 4 题', { exact: true })).toBeVisible()
})
