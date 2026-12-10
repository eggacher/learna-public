/** S25：手机和平板视口下，模板图与题面均可见且不横向溢出。 */
import { expect, test } from '@playwright/test'
import { createChildViaUi, registerViaUi } from './helpers'

test('各类程序模板图在复习页清晰显示', async ({ page }, testInfo) => {
  test.setTimeout(180_000)
  await registerViaUi(page)
  await createChildViaUi(page, '图形测试')
  const entries = [{ label: '甲', value: 60 }, { label: '乙', value: 40 }]
  const cases = [
    { diagram: { type: 'TABLE', title: '统计表', unit: '个', entries, operation: 'SUM', selected: [0, 1] }, label: '统计表，单位个' },
    { diagram: { type: 'BAR_CHART', title: '条形图', unit: '个', entries, operation: 'SUM', selected: [0, 1] }, label: '条形图，单位个' },
    { diagram: { type: 'LINE_CHART', title: '折线图', unit: '个', entries, operation: 'SUM', selected: [0, 1] }, label: '折线图折线图' },
    { diagram: { type: 'PIE_CHART', title: '扇形图', unit: '%', entries, operation: 'SUM', selected: [0, 1] }, label: '扇形图扇形图' },
    { diagram: { type: 'ROUTE', points: ['家', '公园', '学校'], segments: [3, 5], from: 0, to: 2, unit: '千米' }, label: '路线图' },
    { diagram: { type: 'LINE_SEGMENT', points: ['A', 'B', 'C'], segments: [3, 5], from: 0, to: 2, unit: '厘米' }, label: '线段图' },
    { diagram: { type: 'RECTANGLE', width: 6, height: 4, operation: 'AREA', unit: 'cm' }, label: '长方形' },
    { diagram: { type: 'RIGHT_TRIANGLE', width: 6, height: 4, operation: 'AREA', unit: 'cm' }, label: '直角三角形' },
    { diagram: { type: 'CYLINDER_NET', radius: 3, height: 5, unit: 'cm' }, label: '圆柱侧面展开图，长6π厘米，宽5厘米' },
  ]
  let diagram = cases[0]!.diagram
  let judged = false
  await page.route('**/review-attempts/diagram-test/submission', (route) => {
    judged = true
    return route.fulfill({ json: { attemptId: 'diagram-test', status: 'JUDGED', result: 'WRONG', explanation: '先求半径，再计算体积。' } })
  })
  await page.route('**/reviews/practices', (route) => route.fulfill({ json: { practiceId: 'diagram-test', status: 'GENERATING' } }))
  await page.route('**/review-attempts/diagram-test', (route) => route.fulfill({ json: {
    attemptId: 'diagram-test', scheduleId: '', mistakeId: 'mistake-test', childId: 'child-test',
    status: judged ? 'JUDGED' : 'READY', question: '根据图形回答问题。', questionDiagram: diagram, judgeable: true,
    mainKnowledgePoint: null, sourceRef: null, sourceQuestion: null, hint: null, hintUsed: false,
    result: judged ? 'WRONG' : null, explanation: judged ? '先求半径，再计算体积。' : null, judgingMode: null, errorCode: null, answerImageUrl: null,
    createdAt: '2026-12-01T00:00:00.000Z', submittedAt: null, judgedAt: null,
  } }))
  for (const item of cases) {
    diagram = item.diagram
    await page.goto('/review/practice?mistakeId=mistake-test')
    const image = page.getByLabel(item.label, { exact: true })
    await expect(image).toBeVisible({ timeout: 30_000 })
    await expect(page.getByPlaceholder('把答案写在这里')).toBeVisible()
    const bounds = await image.boundingBox()
    expect(bounds).not.toBeNull()
    expect(bounds!.x).toBeGreaterThanOrEqual(0)
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(page.viewportSize()!.width + 1)
    if (item.diagram.type === 'ROUTE' || item.diagram.type === 'LINE_SEGMENT') {
      const points = image.locator('circle')
      expect(await points.count()).toBe(3)
      const positions = await Promise.all([0, 1, 2].map(async (index) => Number(await points.nth(index).getAttribute('cx'))))
      expect((positions[2]! - positions[1]!) / (positions[1]! - positions[0]!)).toBeCloseTo(5 / 3, 3)
    }
    if (process.env.S25_CAPTURE_DIAGRAMS === '1') {
      await page.screenshot({ path: `/tmp/learna-s25-${testInfo.project.name}-${item.diagram.type}.png` })
    }
  }
  await page.getByPlaceholder('把答案写在这里').fill('1')
  await page.getByRole('button', { name: '提交答案', exact: true }).click()
  await expect(page.getByText('解题讲解', { exact: true })).toBeVisible()
  await expect(page.frameLocator('iframe').last().getByText('先求半径，再计算体积。', { exact: true })).toBeVisible()
  await expect(page.getByText('这次独立练习不影响复习进度。', { exact: true })).toBeVisible()
  await expect(page.getByLabel('圆柱侧面展开图，长6π厘米，宽5厘米', { exact: true })).toBeVisible()
})
