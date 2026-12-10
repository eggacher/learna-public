/**
 * S5 错题本真实链路（D 小步）：
 * 报告里勾选收录 → 逐题结果 → 错题本列表 → 详情。
 *
 * 数据全部来自 mistake 服务，页面不再读内存示例；因此这里一律走真实网关。
 */
/// <reference types="node" />
// Playwright 的 multipart 需要 Buffer，而移动端 tsconfig 不含 node 类型；
// 只在这个测试文件里引用，避免影响 App 代码的类型面。
import { execFileSync } from 'node:child_process'
import { test, expect, type APIRequestContext, type Page } from '@playwright/test'
import { loginViaUi } from './helpers'

const gateway = process.env.EXPO_PUBLIC_API_BASE_URL ?? 'http://localhost:3000'

// 真实批改流水线含切题+矫正+判定，单测例 60s 不够。
test.setTimeout(240_000)

/**
 * 内联一张 64×64 PNG：受控批改替身不看像素内容，
 * 这样测试不依赖 node 类型与仓库里的图片文件。
 */
const PAGE_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAoAAAANcCAIAAABAJImUAAAKkklEQVR42u3VIQEAAAzDsPlXPDgXJ08klDQFAM5FAgAwYAAwYADAgAHAgAEAAwYAAwYADBgADBgAMGAAMGAAMGAAwIABwIABAAMGAAMGAAwYAAwYADBgADBgADBgAMCAAcCAAQADBgADBgAMGAAMGAAwYAAwYAAwYADAgAHAgAEAAwYAAwYADBgADBgAMGAAMGAAMGAAwIABwIABAAMGAAMGAAwYAAwYADBgADBgADBgAMCAAcCAAQADBgADBgAMGAAMGAAwYAAwYAAwYADAgAHAgAEAAwYAAwYADBgADBgAMGAAMGAAMGAAwIABwIABAAMGAAMGAAwYAAwYADBgADBgADBgAMCAAcCAAQADBgADBgAMGAAMGAAwYAAwYAAwYADAgAHAgAEAAwYAAwYADBgADBgAMGAAMGAAwIABwIABwIABAAMGAAMGAAwYAAwYADBgADBgAMCAAcCAAcCAAQADBgADBgAMGAAMGAAwYAAwYADAgAHAgAHAgAEAAwYAAwYADBgADBgAMGAAMGAAwIABwIABwIABAAMGAAMGAAwYAAwYADBgADBgAMCAAcCAAcCAAQADBgADBgAMGAAMGAAwYAAwYADAgAHAgAHAgAEAAwYAAwYADBgADBgAMGAAMGAAwIABwIABwIABAAMGAAMGAAwYAAwYADBgADBgAMCAAcCAAcCAAQADBgADBgAMGAAMGAAwYAAwYADAgAHAgAHAgAEAAwYAAwYADBgADBgAMGAAMGAAwIABwIABAAMGAAMGAAMGAAwYAAwYADBgADBgAMCAAcCAAQADBgADBgADBgAMGAAMGAAwYAAwYADAgAHAgAEAAwYAAwYAAwYADBgADBgAMGAAMGAAwIABwIABAAMGAAMGAAMGAAwYAAwYADBgADBgAMCAAcCAAQADBgADBgADBgAMGAAMGAAwYAAwYADAgAHAgAEAAwYAAwYAAwYADBgADBgAMGAAMGAAwIABwIABAAMGAAMGAAMGAAwYAAwYADBgADBgAMCAAcCAAQADBgADBgADBgAMGAAMGAAwYAAwYADAgAHAgAEAAwYAAwYAAwYADBgADBgAMGAAMGAAwIABwIABAAMGAAMGAAOWAAAMGAAMGAAwYAAwYADAgAHAgAEAAwYAAwYADBgADBgADBgAMGAAMGAAwIABwIABAAMGAAMGAAwYAAwYAAwYADBgADBgAMCAAcCAAQADBgADBgAMGAAMGAAMGAAwYAAwYADAgAHAgAEAAwYAAwYADBgADBgADBgAMGAAMGAAwIABwIABAAMGAAMGAAwYAAwYAAwYADBgADBgAMCAAcCAAQADBgADBgAMGAAMGAAMGAAwYAAwYADAgAHAgAEAAwYAAwYADBgADBgADBgAMGAAMGAAwIABwIABAAMGAAMGAAwYAAwYAAwYADBgADBgAMCAAcCAAQADBgADBgAMGAAMGAAMGAAwYAAwYADAgAHAgAEAAwYAAwYADBgADBgAMGAAMGAAMGAAwIABwIABAAMGAAMGAAwYAAwYADBgADBgADBgAMCAAcCAAQADBgADBgAMGAAMGAAwYAAwYAAwYADAgAHAgAEAAwYAAwYADBgADBgAMGAAMGAAMGAAwIABwIABAAMGAAMGAAwYAAwYADBgADBgADBgAMCAAcCAAQADBgADBgAMGAAMGAAwYAAwYAAwYADAgAHAgAEAAwYAAwYADBgADBgAMGAAMGAAMGAAwIABwIABAAMGAAMGAAwYAAwYADBgADBgADBgAMCAAcCAAQADBgADBgAMGAAMGAAwYAAwYAAwYADAgAHAgAEAAwYAAwYADBgADBgAMGAAMGAAwIABwIABwIABAAMGAAMGAAwYAAwYADBgADBgAMCAAcCAAcCAAQADBgADBgAMGAAMGAAwYAAwYADAgAHAgAHAgAEAAwYAAwYADBgADBgAMGAAMGAAwIABwIABwIABAAMGAAMGAAwYAAwYADBgADBgAMCAAcCAAcCAAQADBgADBgAMGAAMGAAwYAAwYADAgAHAgAHAgAEAAwYAAwYADBgADBgAMGAAMGAAwIABwIABwIABAAMGAAMGAAwYAAwYADBgADBgAMCAAcCAAcCAAQADBgADBgAMGAAMGAAwYAAwYADAgAHAgAHAgAEAAwYAAwYADBgADBgAMGAAMGAAwIABwIABwIAlAAADBgADBgAMGAAMGAAwYAAwYADAgAHAgAEAAwYAAwYAAwYADBgADBgAMGAAMGAAwIABwIABAAMGAAMGAAMGAAwYAAwYADBgADBgAMCAAcCAAQADBgADBgADBgAMGAAMGAAwYAAwYADAgAHAgAEAAwYAAwYAAwYADBgADBgAMGAAMGAAwIABwIABAAMGAAMGAAMGAAwYAAwYADBgADBgAMCAAcCAAQADBgADBgADBgAMGAAMGAAwYAAwYADAgAHAgAEAAwYAAwYAAwYADBgADBgAMGAAMGAAwIABwIABAAMGAAMGAAMGAAwYAAwYADBgADBgAMCAAcCAAQADBgADBgADBgAMGAAMGAAwYAAwYADAgAHAgAEAAwYAAwYADBgADBgADBgAMGAAMGAAwIABwIABAAMGAAMGAAwYAAwYAAwYADBgADBgAMCAAcCAAQADBgADBgAMGAAMGAAMGAAwYAAwYADAgAHAgAEAAwYAAwYADBgADBgADBgAMGAAMGAAwIABwIABAAMGAAMGAAwYAAwYAAwYADBgADBgAMCAAcCAAQADBgADBgAMGAAMGAAMGAAwYAAwYADAgAHAgAEAAwYAAwYADBgADBgADBgAMGAAMGAAwIABwIABAAMGAAMGAAwYAAwYAAwYADBgADBgAMCAAcCAAQADBgADBgAMGAAMGAAMGAAwYAAwYADAgAHAgAEAAwYAAwYADBgADBgAMGAAMGAAMGAAwIABwIABAAMGAAMGAAwYAAwYADBgADBgADBgAMCAAcCAAQADBgADBgAMGAAMGAAwYAAwYAAwYADAgAHAgAEAAwYAAwYADBgADBgAMGAAMGAAMGAAwIABwIABAAMGAAMGAAwYAAwYADBgADBgADBgAMCAAcCAAQADBgADBgAMGAAMGAAwYAAwYAAwYADAgAHAgAEAAwYAAwYADBgADBgAMGAAMGAAMGAAwIABwIABAAMGAAMGAAwYAAwYADBgADBgADBgAMCAAcCAAQADBgADBgAMGAAMGAAwYAAwYAAwYADAgAHAgAEAAwYAAwYADBgADBgAMGAAMGAAMGAJAMCAAcCAAQADBgADBgAMGAAMGAAwYAAwYADAgAHAgAHAgAEAAwYAAwYADBgADBgAMGAAMGAAwIABwIABwIABAAMGAAMGAAwYAAwYADBgADBgAMCAAcCAAcCAAQADBgADBgAMGAAMGAAwYAAwYADAgAHAgAHAgAEAAwYAAwYADBgADBgAMGAAMGAAwIABwIABwIABAAMGAAMGAAwYAAwYADBgADBgAMCAAcCAAcCAAQADBgADBgAMGAAMGAAwYAAwYADAgAHAgAHAgAEAAwYAAwYADBgADBgAMGAAMGAAwIABwIABwIABAAMGAAMGAAwYAAwYADBgADBgAMCAAcCAAcCAAQADBoAPBsXD3ig9KD/AAAAAAElFTkSuQmCC',
  'base64',
)

async function prepare(request: APIRequestContext) {
  const account = {
    username: `mistake_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    password: 'test-password-123',
  }
  const registered = await request.post(`${gateway}/api/v1/auth/register`, { data: account })
  const tokens = await registered.json()
  if (!registered.ok()) throw new Error(`register ${registered.status()}: ${JSON.stringify(tokens)}`)
  const headers = { authorization: `Bearer ${tokens.accessToken}` }
  const child = await (
    await request.post(`${gateway}/api/v1/children`, {
      headers,
      data: { nickname: '错题本测试', gradeLevel: 'GRADE_4' },
    })
  ).json()
  return { account, tokens, childId: child.childId as string, headers }
}

/**
 * 造一份真实报告：走 API 上下文上传，不依赖页面 localStorage。
 * 页面登录改用真实登录 UI，避免注入态的不确定性。
 */
async function seedReport(
  request: APIRequestContext,
  headers: Record<string, string>,
  childId: string,
): Promise<string> {
  const upload = await request.post(`${gateway}/api/v1/children/${childId}/grading-images`, {
    headers,
    multipart: { image: { name: 'page.png', mimeType: 'image/png', buffer: PAGE_PNG } },
  })
  if (!upload.ok()) throw new Error(`upload ${upload.status()}: ${await upload.text()}`)
  const image = await upload.json()
  const created = await request.post(`${gateway}/api/v1/children/${childId}/grading-reports`, {
    headers: { ...headers, 'Idempotency-Key': `e2e-${Date.now()}-${Math.random().toString(36).slice(2, 6)}` },
    data: { imageId: image.imageId, subject: 'MATH' },
  })
  if (!created.ok()) throw new Error(`create ${created.status()}: ${await created.text()}`)
  return (await created.json()).reportId as string
}

async function waitCompleted(
  request: APIRequestContext,
  headers: Record<string, string>,
  childId: string,
  reportId: string,
) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const response = await request.get(
      `${gateway}/api/v1/children/${childId}/grading-reports/${reportId}`,
      { headers },
    )
    const body = await response.json()
    if (body.status === 'COMPLETED') return body
    if (body.status === 'FAILED') throw new Error(`report failed: ${body.failureCode}`)
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
  throw new Error('report did not complete in time')
}

/** 收录一题（直接打接口；前端勾选链路由上一条用例覆盖）。 */
async function collectFrame(
  request: APIRequestContext,
  headers: Record<string, string>,
  childId: string,
  report: { reportId: string; frames: { frameId: string; revision: number; canCollect: boolean }[] },
) {
  const frame = report.frames.find((item) => item.canCollect)
  expect(frame, '报告里应有可收录的错题').toBeTruthy()
  const created = await request.post(`${gateway}/api/v1/children/${childId}/mistake-collections`, {
    headers: { ...headers, 'Idempotency-Key': `s5-${Date.now()}-${Math.random().toString(36).slice(2, 6)}` },
    data: {
      items: [
        {
          clientItemId: 'one',
          source: {
            type: 'GRADING_REPORT',
            reportId: report.reportId,
            frameId: frame!.frameId,
            expectedRevision: frame!.revision,
          },
        },
      ],
    },
  })
  if (!created.ok()) throw new Error(`collect ${created.status()}: ${await created.text()}`)
  const collection = await created.json()
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const response = await request.get(
      `${gateway}/api/v1/children/${childId}/mistake-collections/${collection.collectionId}`,
      { headers },
    )
    const body = await response.json()
    const status = body.items[0]?.status
    if (status && status !== 'PROCESSING') return status as string
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
  throw new Error('collection did not settle in time')
}

test('空账号打开错题本是真实空态，不显示示例题', async ({ page, request }) => {
  const { account } = await prepare(request)
  await loginViaUi(page, account)
  await page.getByRole('tab', { name: /错题本/ }).click()

  await expect(page.getByText('已加载 0 道', { exact: true })).toBeVisible()
  await expect(page.getByText('错题本还是空的。', { exact: true })).toBeVisible()
  // 旧版用示例数据填列表，S5 起必须消失
  await expect(page.getByText(/示例题目/)).toHaveCount(0)
})

test('报告里勾选收录，逐题给出结果并出现在错题本', async ({ page, request }) => {
  const { account, childId, headers } = await prepare(request)
  await loginViaUi(page, account)
  await seedReport(request, headers, childId)

  await page.goto('/check')
  await page.getByRole('button', { name: '看这份报告', exact: true }).first().click()
  await expect(page.getByText('批改报告', { exact: true })).toBeVisible({ timeout: 90_000 })

  await page.getByRole('button', { name: '选题收录', exact: true }).click()
  await expect(page.getByText('选择要收进错题本的题', { exact: true })).toBeVisible()
  // 来回切换不丢失选择或重建收录面板。
  const firstChoice = page.getByRole('checkbox').first()
  await firstChoice.click()
  await expect(firstChoice).not.toBeChecked()
  await page.getByRole('button', { name: '返回报告', exact: true }).click()
  await page.getByRole('button', { name: '选题收录', exact: true }).click()
  await expect(firstChoice).not.toBeChecked()
  await firstChoice.click()
  // 只收录 canCollect 的题；默认全选
  await page.getByRole('button', { name: /收进错题本（\d+）/ }).click()
  await expect(page.getByText('正在收录…', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '返回报告', exact: true }).click()
  await page.getByRole('button', { name: '选题收录', exact: true }).click()

  // 逐题终态：已收录 / 同题已在错题本
  await expect(page.getByText(/已收录|同题已在错题本/).first()).toBeVisible({ timeout: 90_000 })
  await expect(page.getByRole('button', { name: '去错题本看看', exact: true })).toBeVisible({ timeout: 90_000 })

  // 服务端确实入库了
  await expect
    .poll(
      async () => {
        const response = await request.get(`${gateway}/api/v1/children/${childId}/mistakes`, { headers })
        return (await response.json()).items.length
      },
      { timeout: 30_000 },
    )
    .toBeGreaterThan(0)

  await page.getByRole('button', { name: '去错题本看看', exact: true }).click()
  await expect(page.getByText(/已加载 \d+ 道/)).toBeVisible()
  await expect(page.getByText(/\/ 数学$/).first()).toBeVisible()
})

test('选题时可为做对的题指定主动复习原因', async ({ page, request }) => {
  const { account, childId, headers } = await prepare(request)
  await loginViaUi(page, account)
  const reportId = await seedReport(request, headers, childId)
  const report = await waitCompleted(request, headers, childId, reportId)
  const correctIndex = report.frames.findIndex((frame: { result: string }) => frame.result === 'CORRECT') + 1
  const wrongIndex = report.frames.findIndex((frame: { canCollect: boolean }) => frame.canCollect) + 1
  expect(correctIndex).toBeGreaterThan(0)
  expect(wrongIndex).toBeGreaterThan(0)
  await page.goto('/check')
  await page.getByRole('button', { name: '看这份报告', exact: true }).first().click()
  await page.getByRole('button', { name: '选题收录', exact: true }).click()
  await page.getByRole('checkbox', { name: `第 ${wrongIndex} 题：已选择` }).click()
  await page.getByRole('checkbox', { name: `第 ${correctIndex} 题：未选择` }).click()
  await page.getByRole('radio', { name: `第 ${correctIndex} 题：需要提示才会` }).click()
  const submission = page.waitForRequest((event) => event.url().includes('/mistake-collections') && event.method() === 'POST')
  await page.getByRole('button', { name: '收进错题本（1）', exact: true }).click()
  const payload = (await submission).postDataJSON()
  expect(payload.items).toHaveLength(1)
  expect(payload.items[0].collectionReason).toBe('NEEDED_HELP')
  await expect(page.getByText('已收录', { exact: true })).toBeVisible({ timeout: 90_000 })
  await expect.poll(async () => {
    const response = await request.get(`${gateway}/api/v1/children/${childId}/mistakes`, { headers })
    return (await response.json()).items.some((item: { collectionReasons: string[] }) => item.collectionReasons.includes('NEEDED_HELP'))
  }, { timeout: 30_000 }).toBe(true)
})

test('单题加入复习失败后复用幂等键重试', async ({ page, request }) => {
  const { account, childId, headers } = await prepare(request)
  await loginViaUi(page, account)
  const reportId = await seedReport(request, headers, childId)
  const report = await waitCompleted(request, headers, childId, reportId)
  const correctIndex = report.frames.findIndex((frame: { result: string }) => frame.result === 'CORRECT') + 1
  const requestKeys: string[] = []
  await page.route('**/mistake-collections', async (route) => {
    if (route.request().method() !== 'POST') {
      await route.continue()
      return
    }
    requestKeys.push((await route.request().allHeaders())['idempotency-key'])
    if (requestKeys.length === 1) {
      await route.abort('failed')
      return
    }
    await route.continue()
  })
  await page.goto('/check')
  await page.getByRole('button', { name: '看这份报告', exact: true }).first().click()
  await page.getByRole('button', { name: `选择第 ${correctIndex} 题`, exact: true }).click()
  await page.getByRole('button', { name: '加入复习', exact: true }).click()
  await page.getByRole('button', { name: '确认加入', exact: true }).click()
  await expect(page.getByRole('button', { name: '重试加入复习', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '重试加入复习', exact: true }).click()
  await expect(page.getByRole('button', { name: '✓ 已加入', exact: true })).toBeVisible({ timeout: 90_000 })
  expect(requestKeys).toHaveLength(2)
  expect(requestKeys[1]).toBe(requestKeys[0])
})

test('同一报告题重复收录时只保留一条错题', async ({ request }) => {
  const { childId, headers } = await prepare(request)
  const reportId = await seedReport(request, headers, childId)
  const report = await waitCompleted(request, headers, childId, reportId)
  expect(await collectFrame(request, headers, childId, report)).toBe('COLLECTED')
  expect(await collectFrame(request, headers, childId, report)).toBe('DUPLICATE')
  const response = await request.get(`${gateway}/api/v1/children/${childId}/mistakes`, { headers })
  expect((await response.json()).items).toHaveLength(1)
})

test('收录请求失败时可重试并复用原幂等键', async ({ page, request }) => {
  const { account, childId, headers } = await prepare(request)
  await loginViaUi(page, account)
  const reportId = await seedReport(request, headers, childId)
  await waitCompleted(request, headers, childId, reportId)
  const requestKeys: string[] = []
  await page.route('**/mistake-collections', async (route) => {
    if (route.request().method() !== 'POST') {
      await route.continue()
      return
    }
    requestKeys.push((await route.request().allHeaders())['idempotency-key'])
    if (requestKeys.length === 1) {
      await route.abort('failed')
      return
    }
    await route.continue()
  })
  await page.goto('/check')
  await page.getByRole('button', { name: '看这份报告', exact: true }).first().click()
  await page.getByRole('button', { name: '选题收录', exact: true }).click()
  await page.getByRole('button', { name: '收进错题本（1）', exact: true }).click()
  await expect(page.getByRole('button', { name: '重试收录', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '重试收录', exact: true }).click()
  await expect(page.getByText('已收录', { exact: true })).toBeVisible({ timeout: 90_000 })
  expect(requestKeys).toHaveLength(2)
  expect(requestKeys[0]).toBeTruthy()
  expect(requestKeys[1]).toBe(requestKeys[0])
})

test('收录受理后轮询断网可恢复同一操作', async ({ page, request }) => {
  const { account, childId, headers } = await prepare(request)
  await loginViaUi(page, account)
  const reportId = await seedReport(request, headers, childId)
  await waitCompleted(request, headers, childId, reportId)
  const requestKeys: string[] = []
  let failedPoll = false
  await page.route('**/mistake-collections', async (route) => {
    if (route.request().method() === 'POST') {
      requestKeys.push((await route.request().allHeaders())['idempotency-key'])
    }
    await route.continue()
  })
  await page.route('**/mistake-collections/*', async (route) => {
    if (!failedPoll && route.request().method() === 'GET') {
      failedPoll = true
      await route.abort('failed')
      return
    }
    await route.continue()
  })
  await page.goto('/check')
  await page.getByRole('button', { name: '看这份报告', exact: true }).first().click()
  await page.getByRole('button', { name: '选题收录', exact: true }).click()
  await page.getByRole('button', { name: '收进错题本（1）', exact: true }).click()
  await expect(page.getByRole('button', { name: '重试收录', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '重试收录', exact: true }).click()
  await expect(page.getByText('已收录', { exact: true })).toBeVisible({ timeout: 90_000 })
  expect(requestKeys).toHaveLength(2)
  expect(requestKeys[1]).toBe(requestKeys[0])
})

test('轮询超时仍显示处理中，可继续查询原操作', async ({ page, request }) => {
  const { account, childId, headers } = await prepare(request)
  await loginViaUi(page, account)
  const reportId = await seedReport(request, headers, childId)
  await waitCompleted(request, headers, childId, reportId)
  let firstPoll = true
  await page.route('**/mistake-collections/*', async (route) => {
    if (firstPoll && route.request().method() === 'GET') {
      firstPoll = false
      const response = await route.fetch()
      const collection = await response.json()
      await page.evaluate(() => {
        const originalNow = Date.now.bind(Date)
        Date.now = () => originalNow() + 61_000
      })
      await route.fulfill({ response, json: { ...collection, status: 'PROCESSING', items: collection.items.map((item: object) => ({ ...item, status: 'PROCESSING' })) } })
      return
    }
    await route.continue()
  })
  await page.goto('/check')
  await page.getByRole('button', { name: '看这份报告', exact: true }).first().click()
  await page.getByRole('button', { name: '选题收录', exact: true }).click()
  await page.getByRole('button', { name: '收进错题本（1）', exact: true }).click()
  await expect(page.getByText('还在处理中，可以重试或稍后回错题本看看。')).toBeVisible({ timeout: 15_000 })
  await expect(page.getByText(/这次共 \d+ 道进入错题本/)).toHaveCount(0)
  await page.getByRole('button', { name: '重试收录', exact: true }).click()
  await expect(page.getByText('已收录', { exact: true })).toBeVisible({ timeout: 90_000 })
})

test('重复收录单独提示，不计作本次新进入错题本', async ({ page, request }) => {
  const { account, childId, headers } = await prepare(request)
  await loginViaUi(page, account)
  const reportId = await seedReport(request, headers, childId)
  const report = await waitCompleted(request, headers, childId, reportId)
  expect(await collectFrame(request, headers, childId, report)).toBe('COLLECTED')
  await page.goto('/check')
  await page.getByRole('button', { name: '看这份报告', exact: true }).first().click()
  await page.getByRole('button', { name: '选题收录', exact: true }).click()
  await page.getByRole('button', { name: '收进错题本（1）', exact: true }).click()
  await expect(page.getByText('同题已在错题本', { exact: true })).toBeVisible({ timeout: 90_000 })
  await expect(page.getByText('这次共 0 道进入错题本。收录的题会从第二天开始安排复习。', { exact: true })).toBeVisible()
})

test('从真实错题出发练同款题并查看判定', async ({ page, request }) => {
  const { account, childId, headers } = await prepare(request)
  const reportId = await seedReport(request, headers, childId)
  const report = await waitCompleted(request, headers, childId, reportId)
  expect(await collectFrame(request, headers, childId, report)).toBe('COLLECTED')
  const response = await request.get(`${gateway}/api/v1/children/${childId}/mistakes`, { headers })
  const mistakeId = (await response.json()).items[0]?.mistakeId
  expect(mistakeId).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/)
  // 分类只是前置条件：固定知识点，不依赖供应商或替身分类输出。
  execFileSync(process.execPath, ['tests/fixtures/classify-mistake.mjs', mistakeId])
  await loginViaUi(page, account)
  await page.goto(`/mistake/${mistakeId}`)
  const practice = page.getByRole('button', { name: '练同款新题', exact: true })
  await expect(practice).toBeEnabled({ timeout: 30_000 })
  await practice.click()
  const answer = page.getByPlaceholder('把答案写在这里')
  const sourceToggle = page.getByRole('button', { name: '对照原题', exact: true })
  await expect(answer).toBeVisible({ timeout: 60_000 })
  await expect(sourceToggle).toBeVisible()
  const questionBox = await sourceToggle.boundingBox()
  const answerBox = await answer.boundingBox()
  expect(questionBox).not.toBeNull()
  expect(answerBox).not.toBeNull()
  if (page.viewportSize()!.width >= 1000) {
    expect(answerBox!.x).toBeGreaterThan(questionBox!.x + questionBox!.width)
  } else {
    expect(answerBox!.y).toBeGreaterThan(questionBox!.y + questionBox!.height)
  }
  await sourceToggle.click()
  await answer.fill('96')
  const submissionKeys: string[] = []
  await page.route('**/review-attempts/*/submission', async (route) => {
    submissionKeys.push((await route.request().allHeaders())['idempotency-key'])
    if (submissionKeys.length === 1) {
      await route.abort('failed')
      return
    }
    await route.continue()
  })
  await page.getByRole('button', { name: '提交答案', exact: true }).click()
  await expect(page.getByText('网络丢失了，请检查网络后重试。', { exact: true }).last()).toBeVisible()
  await expect(answer).toHaveValue('96')
  await page.getByRole('button', { name: '提交答案', exact: true }).click()
  await expect(page.getByRole('button', { name: '回到错题本', exact: true })).toBeVisible({ timeout: 60_000 })
  expect(submissionKeys).toHaveLength(2)
  expect(submissionKeys[1]).toBe(submissionKeys[0])
  await expect(page.getByRole('button', { name: '收起原题', exact: true })).toBeVisible()
  await expect(page.getByText('已经练过了，慢慢来。', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '再来一次', exact: true })).toHaveCount(0)
})

test('复习看提示后答对仍保留题面和提示', async ({ page, request }) => {
  const { account, childId, headers } = await prepare(request)
  const reportId = await seedReport(request, headers, childId)
  const report = await waitCompleted(request, headers, childId, reportId)
  expect(await collectFrame(request, headers, childId, report)).toBe('COLLECTED')
  const response = await request.get(`${gateway}/api/v1/children/${childId}/mistakes`, { headers })
  const mistakeId = (await response.json()).items[0]?.mistakeId
  execFileSync(process.execPath, ['tests/fixtures/classify-mistake.mjs', mistakeId])
  await loginViaUi(page, account)
  await page.goto(`/mistake/${mistakeId}`)
  await page.getByRole('button', { name: '练同款新题', exact: true }).click()
  const answer = page.getByPlaceholder('把答案写在这里')
  await expect(answer).toBeVisible({ timeout: 60_000 })
  await page.getByRole('button', { name: '给我一点提示', exact: true }).click()
  await expect(page.getByText('看过提示的这次练习，不计入近期正确率。', { exact: true })).toBeVisible()
  await answer.fill('104')
  await page.getByRole('button', { name: '提交答案', exact: true }).click()
  await expect(page.getByText('想明白啦！', { exact: true })).toBeVisible({ timeout: 60_000 })
  await expect(page.getByText('看过提示的这次练习，不计入近期正确率。', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '对照原题', exact: true })).toBeVisible()
})

test('复习照片看不清时保留题目并可重新作答', async ({ page, request }) => {
  const { account, childId, headers } = await prepare(request)
  const reportId = await seedReport(request, headers, childId)
  const report = await waitCompleted(request, headers, childId, reportId)
  expect(await collectFrame(request, headers, childId, report)).toBe('COLLECTED')
  const response = await request.get(`${gateway}/api/v1/children/${childId}/mistakes`, { headers })
  const mistakeId = (await response.json()).items[0]?.mistakeId
  execFileSync(process.execPath, ['tests/fixtures/classify-mistake.mjs', mistakeId])
  await loginViaUi(page, account)
  await page.goto(`/mistake/${mistakeId}`)
  await page.getByRole('button', { name: '练同款新题', exact: true }).click()
  await expect(page.getByPlaceholder('把答案写在这里')).toBeVisible({ timeout: 60_000 })
  const chooserPromise = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: '从相册选', exact: true }).click()
  const chooser = await chooserPromise
  await chooser.setFiles({ name: 'answer.png', mimeType: 'image/png', buffer: PAGE_PNG })
  await expect(page.getByText('这张照片我看不清', { exact: true })).toBeVisible({ timeout: 60_000 })
  await expect(page.getByRole('button', { name: '对照原题', exact: true })).toBeVisible()
  await expect(page.getByText('这次不算对也不算错，可以换一种方式再试。', { exact: true })).toBeVisible()
  await expect(page.getByText('这次不算对也不算错，题目还留在今天的复习里。', { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: '再来一次', exact: true }).click()
  await expect(page.getByPlaceholder('把答案写在这里')).toBeVisible({ timeout: 60_000 })
})

test('今日复习照片看不清不完成计划，题面仍可对照', async ({ page, request }) => {
  const { account, childId, headers } = await prepare(request)
  const reportId = await seedReport(request, headers, childId)
  const report = await waitCompleted(request, headers, childId, reportId)
  expect(await collectFrame(request, headers, childId, report)).toBe('COLLECTED')
  const listResponse = await request.get(`${gateway}/api/v1/children/${childId}/mistakes`, { headers })
  const mistakeId = (await listResponse.json()).items[0].mistakeId
  execFileSync(process.execPath, ['tests/fixtures/classify-mistake.mjs', mistakeId])
  const detailResponse = await request.get(`${gateway}/api/v1/children/${childId}/mistakes/${mistakeId}`, { headers })
  const detail = await detailResponse.json()
  expect(detail.knowledgePoint).toBeTruthy()
  // 在隔离门禁库造到期排期，不依赖异步投影的到达时序。
  const scheduleId = execFileSync(process.execPath, ['tests/fixtures/due-review-schedule.mjs', childId, mistakeId, JSON.stringify(detail)], { encoding: 'utf8' }).trim()
  expect(scheduleId).toBeTruthy()
  const internalReview = new URL(process.env.REVIEW_INTERNAL_URL ?? '')
  expect(internalReview.hostname).toBe('localhost')
  expect(internalReview.port).toBe('3106')
  const planned = await request.post(`${internalReview.origin}/internal/plan/run?childId=${childId}`, {
    headers: { 'x-internal-token': process.env.INTERNAL_TOKEN ?? 'dev-internal-change-me' },
  })
  expect(planned.status()).toBe(200)
  await loginViaUi(page, account)
  await page.getByRole('tab', { name: /错题本/ }).click()
  await page.getByRole('button', { name: '开始复习', exact: true }).click({ timeout: 15_000 })
  await expect(page.getByPlaceholder('把答案写在这里')).toBeVisible({ timeout: 60_000 })
  const chooserPromise = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: '从相册选', exact: true }).click()
  const chooser = await chooserPromise
  await chooser.setFiles({ name: 'answer.png', mimeType: 'image/png', buffer: PAGE_PNG })
  await expect(page.getByText('这张照片我看不清', { exact: true })).toBeVisible({ timeout: 60_000 })
  await expect(page.getByText('这次不算对也不算错，题目还留在今天的复习里。', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '对照原题', exact: true })).toBeVisible()
  const todayResponse = await request.get(`${gateway}/api/v1/children/${childId}/reviews/today`, { headers })
  const today = await todayResponse.json()
  expect(today.items.find((item: { scheduleId: string }) => item.scheduleId === scheduleId)?.completedToday).toBe(false)
})

test('错题列表按学科筛选，详情显示来源与索引状态', async ({ page, request }) => {
  const { account, childId, headers } = await prepare(request)
  await loginViaUi(page, account)
  const reportId = await seedReport(request, headers, childId)
  const report = await waitCompleted(request, headers, childId, reportId)
  const status = await collectFrame(request, headers, childId, { reportId, frames: report.frames })
  expect(['COLLECTED', 'DUPLICATE']).toContain(status)

  await page.goto('/')
  await page.getByRole('tab', { name: /错题本/ }).click()
  await expect(page.getByText(/已加载 1 道/)).toBeVisible({ timeout: 30_000 })

  // 切换学科：英语下为空，但已收录的数学题不丢
  await page.getByRole('button', { name: '英语', exact: true }).click()
  await expect(page.getByText('这个学科还没有错题。', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '数学', exact: true }).click()
  await expect(page.getByText(/已加载 1 道/)).toBeVisible()

  // 详情
  await page.getByText(/^\d+ \/ 数学$/).first().click()
  await expect(page.getByText('原题', { exact: true })).toBeVisible()
  // 错因贴在作答下面，和「解题思路」分开；正文走 MathText（iframe），只能断言块在场、没落到降级文案。
  await expect(page.getByText('这一步哪里错了', { exact: true })).toBeVisible()
  await expect(page.getByText('这道题没有留存具体错因，可以对着解题思路自己找一找。', { exact: true })).toHaveCount(0)
  await expect(page.getByText('收录信息', { exact: true })).toBeVisible()
  // 页面上「检查作业」也出现在导航里，这里只看收录信息里的来源标签
  await expect(page.getByText('检查作业', { exact: true }).last()).toBeVisible()
  await expect(page.getByText('检索索引', { exact: true })).toBeVisible()
  // S6 已接入：定期复习由错题本的今日复习安排。
  await expect(page.getByText('定期复习（什么时候再遇到它）由错题本页的「今日复习」安排。', { exact: true })).toBeVisible()
})

test('原题自测默认遮住照片，主动查看后可恢复', async ({ page, request }) => {
  const { account, childId, headers } = await prepare(request)
  const reportId = await seedReport(request, headers, childId)
  const report = await waitCompleted(request, headers, childId, reportId)
  expect(await collectFrame(request, headers, childId, report)).toBe('COLLECTED')
  const response = await request.get(`${gateway}/api/v1/children/${childId}/mistakes`, { headers })
  const mistakeId = (await response.json()).items[0].mistakeId
  await expect.poll(async () => {
    const detail = await request.get(`${gateway}/api/v1/children/${childId}/mistakes/${mistakeId}`, { headers })
    return Boolean((await detail.json()).imageUrl)
  }, { timeout: 60_000 }).toBe(true)
  await loginViaUi(page, account)
  await page.goto(`/mistake/${mistakeId}`)
  await expect(page.getByLabel('原题照片', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '自测原题', exact: true }).click()
  await expect(page.getByLabel('原题照片', { exact: true })).toHaveCount(0)
  // 错因会泄题，跟着作答一起藏起来。
  await expect(page.getByText('这一步哪里错了', { exact: true })).toHaveCount(0)
  await expect(page.getByText('原题照片可能包含之前的作答，自测时暂时隐藏。', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '查看原题照片', exact: true }).click()
  await expect(page.getByLabel('原题照片', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '结束原题自测', exact: true }).click()
  await expect(page.getByRole('button', { name: '自测原题', exact: true })).toBeVisible()
  // 2026-12-08 拍板 B：照片嵌在「原题」卡片里、题干下方，排在「解题思路」之前，不再沉到页面底部
  const photoBox = await page.getByLabel('原题照片', { exact: true }).boundingBox()
  const explanationBox = await page.getByText('解题思路', { exact: true }).boundingBox()
  expect(photoBox && explanationBox && photoBox.y < explanationBox.y).toBe(true)
})

test('宽屏错题主从原位换选并隔离自测状态', async ({ page, request }) => {
  const { account, childId, headers } = await prepare(request)
  const reportId = await seedReport(request, headers, childId)
  const report = await waitCompleted(request, headers, childId, reportId)
  const wrong = report.frames.find((frame: { canCollect: boolean }) => frame.canCollect)
  const correct = report.frames.find((frame: { result: string }) => frame.result === 'CORRECT')
  expect(wrong).toBeTruthy()
  expect(correct).toBeTruthy()
  const collection = await request.post(`${gateway}/api/v1/children/${childId}/mistake-collections`, {
    headers: { ...headers, 'Idempotency-Key': `master-${Date.now()}-${Math.random()}` },
    data: { items: [
      { clientItemId: 'wrong', source: { type: 'GRADING_REPORT', reportId, frameId: wrong.frameId, expectedRevision: wrong.revision } },
      { clientItemId: 'correct', collectionReason: 'PRACTICE', source: { type: 'GRADING_REPORT', reportId, frameId: correct.frameId, expectedRevision: correct.revision } },
    ] },
  })
  expect(collection.status()).toBe(201)
  await expect.poll(async () => {
    const response = await request.get(`${gateway}/api/v1/children/${childId}/mistakes`, { headers })
    return (await response.json()).items.length
  }, { timeout: 60_000 }).toBe(2)
  const listResponse = await request.get(`${gateway}/api/v1/children/${childId}/mistakes`, { headers })
  const entries = (await listResponse.json()).items
  await loginViaUi(page, account)
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/mistakes')
  const homeLayout = page.getByTestId('mistake-home-layout')
  await expect(page.getByTestId(`mistake-detail-${entries[0].mistakeId}`)).toBeVisible()
  await homeLayout.evaluate((element) => element.setAttribute('data-mounted-probe', 'home-preserved'))
  await page.getByRole('button', { name: entries[1].questionExcerpt, exact: true }).click()
  await expect(page).toHaveURL(/\/mistakes$/)
  await expect(page.getByTestId(`mistake-detail-${entries[1].mistakeId}`)).toBeVisible()
  await page.setViewportSize({ width: 686, height: 1097 })
  await expect(page.getByTestId(`mistake-detail-${entries[1].mistakeId}`)).toHaveCount(0)
  await page.setViewportSize({ width: 1280, height: 800 })
  await expect(page.getByTestId(`mistake-detail-${entries[1].mistakeId}`)).toBeVisible()
  await expect(homeLayout).toHaveAttribute('data-mounted-probe', 'home-preserved')
  let releaseFirst: () => void = () => {}
  let markFirstStarted: () => void = () => {}
  let markFirstFinished: () => void = () => {}
  const firstBlocked = new Promise<void>((resolve) => { releaseFirst = resolve })
  const firstStarted = new Promise<void>((resolve) => { markFirstStarted = resolve })
  const firstFinished = new Promise<void>((resolve) => { markFirstFinished = resolve })
  let delayFirst = true
  await page.route(`**/mistakes/${entries[0].mistakeId}`, async (route) => {
    if (delayFirst && route.request().method() === 'GET') {
      delayFirst = false
      const response = await route.fetch()
      markFirstStarted()
      await firstBlocked
      await route.fulfill({ response })
      markFirstFinished()
      return
    }
    await route.continue()
  })
  await page.goto(`/mistake/${entries[0].mistakeId}`)
  const layout = page.getByTestId('mistake-detail-layout')
  await expect(layout).toBeVisible()
  await layout.evaluate((element) => element.setAttribute('data-mounted-probe', 'preserved'))
  try {
    await firstStarted
    await page.getByRole('button', { name: entries[1].questionExcerpt, exact: true }).click()
    await expect(page).toHaveURL(new RegExp(entries[1].mistakeId))
    await expect(page.getByRole('button', { name: '自测原题', exact: true })).toBeVisible()
  } finally {
    releaseFirst()
  }
  await firstFinished
  await expect(page.getByTestId(`mistake-detail-${entries[1].mistakeId}`)).toBeVisible()
  await expect(page.getByTestId(`mistake-detail-${entries[0].mistakeId}`)).toHaveCount(0)
  await expect(page.getByRole('button', { name: entries[1].questionExcerpt, exact: true })).toHaveAttribute('aria-selected', 'true')
  await page.getByRole('button', { name: entries[0].questionExcerpt, exact: true }).click()
  await expect(page).toHaveURL(new RegExp(entries[0].mistakeId))
  await page.getByRole('button', { name: '自测原题', exact: true }).click()
  await expect(page.getByRole('button', { name: '结束原题自测', exact: true })).toBeVisible()
  await page.getByRole('button', { name: entries[1].questionExcerpt, exact: true }).click()
  await expect(page).toHaveURL(new RegExp(entries[1].mistakeId))
  await expect(page.getByRole('button', { name: '自测原题', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '结束原题自测', exact: true })).toHaveCount(0)
  await expect(layout).toHaveAttribute('data-mounted-probe', 'preserved')
  await expect(page.getByRole('button', { name: entries[1].questionExcerpt, exact: true })).toHaveAttribute('aria-selected', 'true')
  await page.setViewportSize({ width: 1097, height: 686 })
  await expect(page.getByRole('button', { name: entries[1].questionExcerpt, exact: true })).toBeVisible()
  await page.setViewportSize({ width: 686, height: 1097 })
  await expect(page.getByRole('button', { name: entries[1].questionExcerpt, exact: true })).toHaveCount(0)
  await expect(page.getByLabel('主导航', { exact: true })).toBeVisible()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.getByRole('button', { name: entries[1].questionExcerpt, exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '自测原题', exact: true })).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL(/\/mistakes$/)
  await expect(page.getByRole('button', { name: entries[0].questionExcerpt, exact: true })).toBeVisible()
})

test('返回错题本时重新读取新增收录', async ({ page, request }) => {
  const { account, childId, headers } = await prepare(request)
  const reportId = await seedReport(request, headers, childId)
  const report = await waitCompleted(request, headers, childId, reportId)
  await loginViaUi(page, account)
  await page.getByRole('tab', { name: /错题本/ }).click()
  await expect(page.getByText('错题本还是空的。', { exact: true })).toBeVisible()
  await page.getByRole('tab', { name: /我的/ }).click()
  expect(await collectFrame(request, headers, childId, report)).toBe('COLLECTED')
  await page.getByRole('tab', { name: /错题本/ }).click()
  await expect(page.getByText('已加载 1 道', { exact: true })).toBeVisible()
})

test('切换孩子后迟到的错题列表不会覆盖新孩子', async ({ page, request }) => {
  const { account, childId, headers } = await prepare(request)
  const otherResponse = await request.post(`${gateway}/api/v1/children`, { headers, data: { nickname: '第二孩子', gradeLevel: 'GRADE_4' } })
  expect(otherResponse.status()).toBe(201)
  const reportId = await seedReport(request, headers, childId)
  const report = await waitCompleted(request, headers, childId, reportId)
  expect(await collectFrame(request, headers, childId, report)).toBe('COLLECTED')
  const oldResponse = await request.get(`${gateway}/api/v1/children/${childId}/mistakes`, { headers })
  const oldQuestion = (await oldResponse.json()).items[0].questionExcerpt
  await loginViaUi(page, account)
  await page.setViewportSize({ width: 1280, height: 800 })
  let releaseOld: () => void = () => {}
  let markStarted: () => void = () => {}
  let markFinished: () => void = () => {}
  const blocked = new Promise<void>((resolve) => { releaseOld = resolve })
  const started = new Promise<void>((resolve) => { markStarted = resolve })
  const finished = new Promise<void>((resolve) => { markFinished = resolve })
  await page.route(`**/api/v1/children/${childId}/mistakes?*`, async (route) => {
    const response = await route.fetch()
    markStarted()
    await blocked
    await route.fulfill({ response })
    markFinished()
  })
  await page.getByRole('tab', { name: '错题本', exact: true }).click()
  try {
    await started
    await page.getByRole('tab', { name: '我的', exact: true }).click()
    await page.getByRole('button', { name: '第二孩子 · 四年级', exact: true }).click({ timeout: 15_000 })
    await page.getByRole('tab', { name: '错题本', exact: true }).click()
    await expect(page.getByText('错题本还是空的。', { exact: true })).toBeVisible()
  } finally {
    releaseOld()
  }
  await finished
  await expect(page.getByRole('button', { name: oldQuestion, exact: true })).toHaveCount(0)
  await expect(page.getByText('错题本还是空的。', { exact: true })).toBeVisible()
})

test('跨账号看不到别人的错题', async ({ page, request }) => {
  const first = await prepare(request)
  const second = await prepare(request)
  const reportId = await seedReport(request, first.headers, first.childId)
  const report = await waitCompleted(request, first.headers, first.childId, reportId)
  await collectFrame(request, first.headers, first.childId, { reportId, frames: report.frames })

  // 第一个账号确实有错题
  await expect
    .poll(
      async () => {
        const response = await request.get(`${gateway}/api/v1/children/${first.childId}/mistakes`, {
          headers: first.headers,
        })
        return (await response.json()).items.length
      },
      { timeout: 30_000 },
    )
    .toBeGreaterThan(0)

  // 换另一个账号登录：看到的是自己的空错题本，不是别人的题
  await loginViaUi(page, second.account)
  await page.getByRole('tab', { name: /错题本/ }).click()
  await expect(page.getByText('错题本还是空的。', { exact: true })).toBeVisible()
  await expect(page.getByText('已加载 0 道', { exact: true })).toBeVisible()
})

test('拍错题裁剪页在竖屏平板上操作区不遮挡画布', async ({ page, request }) => {
  await page.setViewportSize({ width: 686, height: 1097 })
  const { account } = await prepare(request)
  await loginViaUi(page, account)
  await page.goto('/mistake/capture')
  const chooserPromise = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: '从相册选', exact: true }).click()
  const chooser = await chooserPromise
  await chooser.setFiles({ name: 'page.png', mimeType: 'image/png', buffer: PAGE_PNG })
  const canvas = page.getByTestId('photo-crop-canvas')
  const button = page.getByRole('button', { name: '✓ 就裁这块' })
  await expect(canvas).toBeVisible()
  await expect(button).toBeVisible()
  const canvasBox = await canvas.boundingBox()
  const buttonBox = await button.boundingBox()
  expect(canvasBox).not.toBeNull()
  expect(buttonBox).not.toBeNull()
  expect(canvasBox!.height).toBeGreaterThanOrEqual(240)
  expect(buttonBox!.y).toBeGreaterThanOrEqual(canvasBox!.y + canvasBox!.height)
})

test('拍题识别未结束前不开放可被覆盖的草稿', async ({ page, request }) => {
  const { account } = await prepare(request)
  await loginViaUi(page, account)
  let releaseRecognition: () => void = () => {}
  let markRecognitionStarted: () => void = () => {}
  const blocked = new Promise<void>((resolve) => { releaseRecognition = resolve })
  const started = new Promise<void>((resolve) => { markRecognitionStarted = resolve })
  await page.route('**/mistake-photos/*/recognize', async (route) => {
    markRecognitionStarted()
    await blocked
    await route.continue()
  })
  await page.goto('/mistake/capture')
  const chooserPromise = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: '从相册选', exact: true }).click()
  const chooser = await chooserPromise
  await chooser.setFiles({ name: 'page.png', mimeType: 'image/png', buffer: PAGE_PNG })
  await page.getByText('✓ 就裁这块', { exact: true }).click()
  try {
    await started
    await expect(page.getByText('正在识别题目…', { exact: true })).toBeVisible()
    await expect(page.getByPlaceholder('把题目内容写清楚')).toHaveCount(0)
  } finally {
    releaseRecognition()
  }
  await expect(page.getByPlaceholder('把题目内容写清楚')).toBeVisible({ timeout: 60_000 })
})

test('拍题收录受理后断网可重试原操作', async ({ page, request }) => {
  const { account } = await prepare(request)
  await loginViaUi(page, account)
  await page.goto('/mistake/capture')
  const chooserPromise = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: '从相册选', exact: true }).click()
  const chooser = await chooserPromise
  await chooser.setFiles({ name: 'page.png', mimeType: 'image/png', buffer: PAGE_PNG })
  await page.getByText('✓ 就裁这块', { exact: true }).click()
  const draftTitle = page.getByText('核对一下，再收录', { exact: true })
  const photo = page.getByLabel('刚拍的照片', { exact: true })
  await expect(draftTitle).toBeVisible({ timeout: 60_000 })
  await expect(page.getByText('正在识别题目…', { exact: true })).toHaveCount(0, { timeout: 60_000 })
  await expect(photo).toBeVisible()
  // 作答常有多行（分步计算、选项加批注）：必须是可换行的多行框，web 上渲染为 textarea
  await expect(page.getByPlaceholder('写下你当时的答案')).toHaveJSProperty('tagName', 'TEXTAREA')
  const photoBox = await photo.boundingBox()
  const draftBox = await draftTitle.boundingBox()
  expect(photoBox).not.toBeNull()
  expect(draftBox).not.toBeNull()
  if (page.viewportSize()!.width >= 1000) {
    expect(draftBox!.x).toBeGreaterThan(photoBox!.x + photoBox!.width)
  } else {
    expect(draftBox!.y).toBeGreaterThan(photoBox!.y + photoBox!.height)
  }
  await page.getByPlaceholder('把题目内容写清楚').fill('12 × 8 等于多少？')
  const requestKeys: string[] = []
  let failedPoll = false
  await page.route('**/mistake-collections', async (route) => {
    if (route.request().method() === 'POST') requestKeys.push((await route.request().allHeaders())['idempotency-key'])
    await route.continue()
  })
  await page.route('**/mistake-collections/*', async (route) => {
    if (!failedPoll && route.request().method() === 'GET') {
      failedPoll = true
      await route.abort('failed')
      return
    }
    await route.continue()
  })
  await page.getByRole('button', { name: '收进错题本', exact: true }).click()
  await expect(page.getByRole('button', { name: '重试收录', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '重试收录', exact: true }).click()
  await expect(page.getByText('已经收进错题本', { exact: true })).toBeVisible({ timeout: 90_000 })
  expect(requestKeys).toHaveLength(2)
  expect(requestKeys[1]).toBe(requestKeys[0])
})

test('拍题收录页给出可编辑草稿而不是自动入库', async ({ page, request }) => {
  const { account } = await prepare(request)
  await loginViaUi(page, account)
  await page.goto('/mistake/capture')

  await expect(page.getByText('拍清楚一点，剩下的我来整理', { exact: true })).toBeVisible()
  // 明确说明不判对错，避免和批改混淆
  await expect(page.getByText(/不判断对错/)).toBeVisible()
  await expect(page.getByRole('button', { name: '拍照', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '从相册选', exact: true })).toBeVisible()
})

/**
 * S30：待分类（无知识点）的错题也能点「练同款新题」。
 * 出题与轮询用替身，只验证按钮不再被知识点闸住、点击能进作答页。
 */
test('待分类错题没有知识点也能练同款新题', async ({ page, request }) => {
  const { account, childId, headers } = await prepare(request)
  const reportId = await seedReport(request, headers, childId)
  const report = await waitCompleted(request, headers, childId, reportId)
  expect(await collectFrame(request, headers, childId, report)).toBe('COLLECTED')

  const list = await request.get(`${gateway}/api/v1/children/${childId}/mistakes`, { headers })
  const mistakeId = (await list.json()).items[0]?.mistakeId
  // 关键前提：不跑 classify-mistake 夹具，这道题保持未分类
  const detail = await request.get(`${gateway}/api/v1/children/${childId}/mistakes/${mistakeId}`, { headers })
  expect((await detail.json()).knowledgePoint ?? null).toBeNull()

  await page.route('**/reviews/practices', (route) =>
    route.fulfill({ json: { practiceId: 'unclassified-test', status: 'GENERATING' } }),
  )
  await page.route('**/review-attempts/unclassified-test', (route) =>
    route.fulfill({
      json: {
        attemptId: 'unclassified-test', scheduleId: '', mistakeId, childId,
        status: 'READY', question: '一道生成的同款新题', questionDiagram: null, judgeable: true,
        mainKnowledgePoint: null, sourceRef: null, sourceQuestion: '原题', hint: null, hintUsed: false,
        result: null, explanation: null, judgingMode: null, errorCode: null, answerImageUrl: null,
        createdAt: '2026-12-01T00:00:00.000Z', submittedAt: null, judgedAt: null,
      },
    }),
  )

  await loginViaUi(page, account)
  await page.goto(`/mistake/${mistakeId}`)
  const practice = page.getByRole('button', { name: '练同款新题', exact: true })
  await expect(practice).toBeEnabled({ timeout: 30_000 })
  await practice.click()
  await expect(page.getByPlaceholder('把答案写在这里')).toBeVisible({ timeout: 60_000 })
})
