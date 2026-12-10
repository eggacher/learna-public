/** 离线读取页面可见 SVG 元素的屏幕几何量；只产证据，不判断数学正确或用于生产放行。 */
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { resolveBrowserExecutable } from '../dist/animation/freepage/browser.js'

const [inputPath, stageText, ...selectors] = process.argv.slice(2)
const stage = Number(stageText)
if (!inputPath || !Number.isInteger(stage) || stage < 1 || stage > 8 || selectors.length === 0) {
  throw new Error('用法：node scripts/freepage-geometry-probe.mjs 外壳HTML 幕号 CSS选择器...')
}
const inputUrl = pathToFileURL(resolve(inputPath)).href
const executablePath = resolveBrowserExecutable(process.env)
if (!executablePath) {
  throw new Error('找不到浏览器，不能采集几何证据')
}
const browser = await chromium.launch({ executablePath, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] })
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 850 } })
  await page.route('**/*', (route) => {
    return route.request().url() === inputUrl ? route.continue() : route.abort()
  })
  await page.goto(inputUrl)
  await page.waitForFunction(() => !document.querySelector('#next').disabled, { timeout: 10000 })
  for (let index = 1; index < stage; index += 1) {
    if (await page.locator('#next').isDisabled()) {
      throw new Error(`页面在第 ${index} 幕停止，不能检查第 ${stage} 幕`)
    }
    await page.locator('#next').click()
    await page.waitForTimeout(3000)
  }
  const frame = page.frames()[1]
  if (!frame) {
    throw new Error('没有内嵌页面')
  }
  const result = await frame.evaluate((queries) => {
    const svg = document.querySelector('svg')
    if (!svg) {
      throw new Error('页面没有 SVG')
    }
    const svgBox = svg.getBoundingClientRect()
    const records = queries.map((selector) => {
      const matches = [...svg.querySelectorAll(selector)]
      const elements = matches.map((element) => {
        const box = element.getBoundingClientRect()
        const style = getComputedStyle(element)
        let hidden = false
        for (let ancestor = element; ancestor; ancestor = ancestor.parentElement) {
          const ancestorStyle = getComputedStyle(ancestor)
          if (ancestorStyle.display === 'none' || ancestorStyle.visibility === 'hidden' || Number(ancestorStyle.opacity) === 0) {
            hidden = true
            break
          }
        }
        // 线段的包围盒可能有一边为零；带描边的线仍可能看得见。
        const hasExtent = box.width > 0 && box.height > 0
          || element.tagName.toLowerCase() === 'line' && (box.width > 0 || box.height > 0) && style.stroke !== 'none'
        const visible = hasExtent && !hidden
        return {
          tag: element.tagName.toLowerCase(),
          id: element.id || null,
          visible,
          // 用 SVG 本身为参照，便于不同屏幕缩放下比较；包围盒不等于真实填充形状。
          box: {
            left: (box.left - svgBox.left) / svgBox.width,
            top: (box.top - svgBox.top) / svgBox.height,
            right: (box.right - svgBox.left) / svgBox.width,
            bottom: (box.bottom - svgBox.top) / svgBox.height,
          },
        }
      })
      return { selector, count: matches.length, visibleCount: elements.filter((element) => element.visible).length, elements }
    })
    return { svgWidth: svgBox.width, svgHeight: svgBox.height, records }
  }, selectors)
  console.log(JSON.stringify({ inputPath, stage, caption: await page.locator('#caption').textContent(), ...result }, null, 2))
} finally {
  await browser.close()
}
