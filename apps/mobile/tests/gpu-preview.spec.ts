/** 可选 GPU 联调：从检查页选择图片，经真实网关显示待复核预览。 */
import { resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { test, expect, type APIRequestContext, type Page } from '@playwright/test'

const gateway = process.env.EXPO_PUBLIC_API_BASE_URL ?? 'http://localhost:3000'
const fixture = process.env.GPU_PREVIEW_E2E_IMAGE ?? resolve(process.cwd(), '../../server/apps/grading/test/fixtures/page.png')

test.skip(process.env.GPU_REVIEW_GATE_TEST !== '1', '仅在显式启用 GPU 门禁联调时执行')
test.use({ screenshot: 'off' })

async function prepareAccount(page: Page, request: APIRequestContext) {
  const account = await request.post(`${gateway}/api/v1/auth/register`, {
    data: { username: `preview_${randomUUID().slice(0, 12)}`, password: 'test-password-123' },
  })
  expect(account.status()).toBe(201)
  const tokens = await account.json()
  const child = await request.post(`${gateway}/api/v1/children`, {
    headers: { authorization: `Bearer ${tokens.accessToken}` },
    data: { nickname: '预览测试', gradeLevel: 'GRADE_4' },
  })
  expect(child.status()).toBe(201)
  await page.addInitScript(({ access, refresh, localGateway }) => {
    const nativeFetch = window.fetch.bind(window)
    window.fetch = (input, init) => {
      if (typeof input === 'string' && /^https?:/.test(input)) {
        const url = new URL(input)
        if (url.pathname.startsWith('/api/v1/')) {
          return nativeFetch(localGateway + url.pathname + url.search, init)
        }
      }
      return nativeFetch(input, init)
    }
    localStorage.setItem('learna.accessToken', access)
    localStorage.setItem('learna.refreshToken', refresh)
  }, { access: tokens.accessToken, refresh: tokens.refreshToken, localGateway: gateway })
}

test('检查页可预览增强图和待确认区域', async ({ page, request }) => {
  await prepareAccount(page, request)
  await page.goto('/check')
  const button = page.getByRole('button', { name: '选择照片预览' })
  await expect(button).toBeVisible({ timeout: 30_000 })
  const chooserPromise = page.waitForEvent('filechooser')
  await button.click()
  const chooser = await chooserPromise
  await chooser.setFiles(fixture)
  await expect(page.getByText(/识别到 \d+ 个题目候选，\d+ 个区域待确认/)).toBeVisible({ timeout: 60_000 })
  if (process.env.GPU_PREVIEW_EXPECT_EDGE_WARNING === '1') {
    await expect(page.getByText(/可能存在内容截断/)).toBeVisible()
  }
  const originalImageResponse = page.waitForResponse((response) => response.url().includes('/grading-files/') && response.ok())
  await page.getByRole('button', { name: '查看原图对照' }).click()
  await expect(page.getByLabel('上传的原图')).toBeVisible()
  await originalImageResponse
  if (process.env.GPU_PREVIEW_TEST_ORIGINAL === '1') {
    await page.getByRole('button', { name: '用原图重新生成预览' }).click()
    await expect(page.getByText('已使用原图生成新预览，请重新核对题框。')).toBeVisible({ timeout: 60_000 })
  }
  await expect(page.getByRole('button', { name: '确认并开始批改' })).toBeDisabled()
  await page.getByRole('button', { name: '查看待确认区域' }).click()
  await expect(page.getByRole('button', { name: '隐藏待确认区域' })).toBeVisible()
  if (process.env.GPU_PREVIEW_E2E_EXPECT_LABEL) {
    const label = process.env.GPU_PREVIEW_E2E_EXPECT_LABEL
    await page.getByRole('button', { name: `选择题框 ${label} 区域 1` }).click()
    await page.getByRole('button', { name: '调整当前题框' }).click()
    const draft = page.getByLabel('正在调整的预览题框')
    await expect(draft).toBeVisible()
    await draft.scrollIntoViewIfNeeded()
    const before = await draft.boundingBox()
    expect(before).not.toBeNull()
    if (!before) {
      throw new Error('预览题框没有显示尺寸')
    }
    await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2)
    await page.mouse.down()
    await page.mouse.move(before.x + before.width / 2 + 30, before.y + before.height / 2 + 10, { steps: 10 })
    await page.mouse.up()
    await expect.poll(async () => (await draft.boundingBox())?.x ?? 0).toBeGreaterThan(before.x + 2)
    await page.getByRole('button', { name: '取消调整' }).click()
    const question = page.getByRole('button', { name: `选择题框 ${label} 区域 1` })
    await expect.poll(async () => Math.abs(((await question.boundingBox())?.x ?? 0) - before.x)).toBeLessThan(2)
    await page.getByRole('button', { name: '调整当前题框' }).click()
    await draft.scrollIntoViewIfNeeded()
    const second = await draft.boundingBox()
    if (!second) {
      throw new Error('预览题框没有显示尺寸')
    }
    await page.mouse.move(second.x + second.width / 2, second.y + second.height / 2)
    await page.mouse.down()
    await page.mouse.move(second.x + second.width / 2 + 30, second.y + second.height / 2 + 10, { steps: 10 })
    await page.mouse.up()
    await page.getByRole('button', { name: '应用本次调整' }).click()
    await expect(page.getByRole('button', { name: '调整当前题框' })).toBeVisible()
    await expect.poll(async () => (await question.boundingBox())?.x ?? 0).toBeGreaterThan(before.x + 2)
    await page.getByRole('button', { name: '调整当前题框' }).click()
    await draft.scrollIntoViewIfNeeded()
    const beforeResize = await draft.boundingBox()
    const handle = await page.getByLabel('拖这里调整预览题框大小').boundingBox()
    if (!beforeResize || !handle) {
      throw new Error('预览题框或缩放手柄没有显示尺寸')
    }
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2)
    await page.mouse.down()
    await page.mouse.move(handle.x + handle.width / 2 + 25, handle.y + handle.height / 2 + 20, { steps: 10 })
    await page.mouse.up()
    await expect.poll(async () => (await draft.boundingBox())?.width ?? 0).toBeGreaterThan(beforeResize.width + 2)
    await page.getByRole('button', { name: '应用本次调整' }).click()
    await page.getByRole('button', { name: '复制为正文区域' }).click()
    await page.getByRole('button', { name: '删除当前区域' }).click()
    await expect(page.getByRole('button', { name: `选择题框 ${label} 区域 2` })).toHaveCount(0)
    await page.getByRole('button', { name: `选择题框 ${label} 区域 1`, exact: true }).click()
    await page.getByRole('button', { name: '复制为正文区域' }).click()
    await page.getByRole('button', { name: '复制此区域为新题' }).click()
    await page.getByLabel('新题名称').fill('复核题')
    await page.getByRole('button', { name: '添加新题', exact: true }).click()
    await expect(page.getByRole('button', { name: '选择题框 复核题 区域 1' })).toBeVisible()
    await page.getByRole('button', { name: '复制为共同材料' }).click()
    await page.getByRole('button', { name: '调整当前题框' }).click()
    await draft.scrollIntoViewIfNeeded()
    const materialBefore = await draft.boundingBox()
    if (!materialBefore) {
      throw new Error('共同材料没有显示尺寸')
    }
    await page.mouse.move(materialBefore.x + materialBefore.width / 2, materialBefore.y + materialBefore.height / 2)
    await page.mouse.down()
    await page.mouse.move(materialBefore.x + materialBefore.width / 2 + 25,
      materialBefore.y + materialBefore.height / 2 + 10, { steps: 10 })
    await page.mouse.up()
    await expect.poll(async () => (await draft.boundingBox())?.x ?? 0).toBeGreaterThan(materialBefore.x + 2)
    await page.getByRole('button', { name: '应用本次调整' }).click()
    await page.getByRole('button', { name: '将当前题合并到其他题' }).click()
    await page.getByRole('button', { name: `合并到 ${label}（第 1 项）` }).click()
    await expect(page.getByRole('button', { name: '选择题框 复核题 区域 1' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: `选择题框 ${label} 区域 3` })).toBeVisible()
    const adjusted = await question.boundingBox()
    if (!adjusted) {
      throw new Error('调整后没有显示题框')
    }
    await page.getByRole('button', { name: '保存题框草稿' }).click()
    await expect(page.getByText('题框草稿已保存。')).toBeVisible()
    await page.getByRole('button', { name: '重新读取已保存草稿' }).click()
    await expect(page.getByText('已重新读取保存的题框。')).toBeVisible()
    const restored = page.getByRole('button', { name: `选择题框 ${label} 区域 1`, exact: true })
    await expect(restored).toHaveCount(1, { timeout: 10_000 })
    await expect.poll(async () => Math.abs(((await restored.boundingBox())?.x ?? 0) - adjusted.x)).toBeLessThan(2)
    await expect.poll(async () => Math.abs(((await restored.boundingBox())?.width ?? 0) - adjusted.width)).toBeLessThan(2)
    await page.reload()
    await page.getByRole('button', { name: '继续上次预览' }).click({ timeout: 30_000 })
    const resumed = page.getByRole('button', { name: `选择题框 ${label} 区域 1` })
    await expect(resumed).toBeVisible()
    await expect(page.getByRole('button', { name: `选择题框 ${label} 区域 3` })).toBeVisible()
    await expect(page.getByRole('button', { name: `选择题框 ${label} 材料 2` })).toBeVisible()
    await expect.poll(async () => Math.abs(((await resumed.boundingBox())?.x ?? 0) - adjusted.x)).toBeLessThan(2)
    await expect.poll(async () => Math.abs(((await resumed.boundingBox())?.width ?? 0) - adjusted.width)).toBeLessThan(2)
    await page.getByRole('button', { name: '从待确认区域新建题目' }).click()
    await page.getByRole('button', { name: '选择待确认区域 1', exact: true }).click()
    await page.getByLabel('待确认区域的新题名称').fill('新增复核题')
    await page.getByRole('button', { name: '复制该区域为新题' }).click()
    await expect(page.getByRole('button', { name: '选择题框 新增复核题 区域 1' })).toBeVisible()
    await page.getByRole('button', { name: '保存题框草稿' }).click()
    await expect(page.getByText('题框草稿已保存。')).toBeVisible()
    await page.reload()
    await page.getByRole('button', { name: '继续上次预览' }).click({ timeout: 30_000 })
    await expect(page.getByRole('button', { name: '选择题框 新增复核题 区域 1' })).toBeVisible()
    await page.getByRole('checkbox', { name: /我已核对整页/ }).click()
    await page.getByRole('button', { name: '确认并开始批改' }).click()
    await expect(page.getByText('批改报告', { exact: true })).toBeVisible({ timeout: 60_000 })
  }
})

test('上次预览读取失败时可以重试', async ({ page, request }) => {
  await prepareAccount(page, request)
  let attempts = 0
  await page.route('**/grading-images/gpu-preview-latest', async (route) => {
    attempts += 1
    if (attempts === 1) {
      await route.abort('failed')
    } else {
      await route.continue()
    }
  })
  await page.goto('/check')
  await expect(page.getByText('上次预览暂时没能读取。')).toBeVisible({ timeout: 30_000 })
  await page.getByRole('button', { name: '重试读取上次预览' }).click()
  await expect(page.getByText('上次预览暂时没能读取。')).toBeHidden()
  expect(attempts).toBe(2)
})

test('跨栏建议可以由用户加入同一道题并保存', async ({ page, request }) => {
  const crossImage = process.env.GPU_PREVIEW_E2E_CROSS_IMAGE
  test.skip(!crossImage, '仅对明确提供的跨栏样张执行')
  if (!crossImage) {
    return
  }
  await prepareAccount(page, request)
  await page.goto('/check')
  const choose = page.getByRole('button', { name: '选择照片预览' })
  await expect(choose).toBeVisible({ timeout: 30_000 })
  const chooserPromise = page.waitForEvent('filechooser')
  await choose.click()
  const chooser = await chooserPromise
  await chooser.setFiles(crossImage)
  const question = page.getByRole('button', { name: '选择题框 15 区域 1', exact: true })
  await expect(question).toBeVisible({ timeout: 60_000 })
  await question.click()
  await page.getByRole('button', { name: '将跨栏建议 1 加入正文' }).click()
  await expect(page.getByRole('button', { name: '选择题框 15 区域 2', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '保存题框草稿' }).click()
  await expect(page.getByText('题框草稿已保存。')).toBeVisible()
  await page.reload()
  await page.getByRole('button', { name: '继续上次预览' }).click({ timeout: 30_000 })
  await expect(page.getByRole('button', { name: '选择题框 15 区域 2', exact: true })).toBeVisible()
})
