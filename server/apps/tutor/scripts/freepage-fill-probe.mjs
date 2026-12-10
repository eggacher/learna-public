/** 离线测量选中 SVG 图形的填充覆盖率；包围盒覆盖率不是数学正确性或生产放行判据。 */
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { resolveBrowserExecutable } from '../dist/animation/freepage/browser.js'

const [inputPath, stageText, selector] = process.argv.slice(2)
const stage = Number(stageText)
if (!inputPath || !Number.isInteger(stage) || stage < 0 || stage > 8 || !selector) {
  throw new Error('用法：node scripts/freepage-fill-probe.mjs 页面HTML 幕号 CSS选择器（幕号0代表独立原型）')
}
const executablePath = resolveBrowserExecutable(process.env)
if (!executablePath) {
  throw new Error('找不到浏览器，不能测量填充')
}
const inputUrl = pathToFileURL(resolve(inputPath)).href
const browser = await chromium.launch({ executablePath, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] })
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 850 } })
  await page.route('**/*', (route) => {
    return route.request().url() === inputUrl ? route.continue() : route.abort()
  })
  await page.goto(inputUrl)
  if (stage > 0) {
    await page.waitForFunction(() => !document.querySelector('#next').disabled, { timeout: 10000 })
    for (let index = 1; index < stage; index += 1) {
      if (await page.locator('#next').isDisabled()) {
        throw new Error(`页面在第 ${index} 幕停止，无法检查第 ${stage} 幕`)
      }
      await page.locator('#next').click()
      await page.waitForTimeout(3000)
    }
  }
  const target = stage === 0 ? page : page.frames()[1]
  if (!target) {
    throw new Error('没有内嵌页面')
  }
  const result = await target.evaluate((query) => {
    const elements = [...document.querySelectorAll(query)]
    if (!elements.length || elements.length > 100 || elements.some((element) => !(element instanceof SVGGeometryElement))) {
      throw new Error('选择器必须匹配 1–100 个 SVG 几何元素')
    }
    const bounds = elements.map((element) => element.getBoundingClientRect())
    const region = {
      left: Math.min(...bounds.map((box) => box.left)),
      right: Math.max(...bounds.map((box) => box.right)),
      top: Math.min(...bounds.map((box) => box.top)),
      bottom: Math.max(...bounds.map((box) => box.bottom)),
    }
    if (region.right <= region.left || region.bottom <= region.top) {
      throw new Error('图形包围盒为空')
    }
    const inverses = elements.map((element) => {
      const matrix = element.getScreenCTM()
      if (!matrix) {
        throw new Error('图形变换矩阵不可用')
      }
      return matrix.inverse()
    })
    const width = 120
    const height = 80
    let covered = 0
    let overlapping = 0
    for (let row = 0; row < height; row += 1) {
      for (let column = 0; column < width; column += 1) {
        const point = new DOMPoint(
          region.left + (column + 0.5) * (region.right - region.left) / width,
          region.top + (row + 0.5) * (region.bottom - region.top) / height,
        )
        let matches = 0
        for (let index = 0; index < elements.length; index += 1) {
          if (elements[index].isPointInFill(point.matrixTransform(inverses[index]))) {
            matches += 1
          }
        }
        if (matches > 0) {
          covered += 1
        }
        if (matches > 1) {
          overlapping += 1
        }
      }
    }
    return { count: elements.length, grid: { width, height }, region, coverage: covered / (width * height), overlap: overlapping / (width * height) }
  }, selector)
  console.log(JSON.stringify({ inputPath, stage, selector, ...result }, null, 2))
} finally {
  await browser.close()
}
