/** 离线复核 S23 基线的场景道快照：逐幕截图和记录字幕，不调用模型或网络。 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { resolveBrowserExecutable } from '../dist/animation/freepage/browser.js'

const [inputPath, outputPath] = process.argv.slice(2)
if (!inputPath || !outputPath) {
  throw new Error('用法：node scripts/s23-shadow-scene-review.mjs 场景快照HTML 输出目录')
}
const executablePath = resolveBrowserExecutable(process.env)
if (!executablePath) {
  throw new Error('找不到浏览器，无法复核')
}
mkdirSync(outputPath, { recursive: true })
const inputUrl = pathToFileURL(resolve(inputPath)).href
const browser = await chromium.launch({ executablePath, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] })
const observations = []
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 850 } })
  await page.route('**/*', (route) => {
    return route.request().url() === inputUrl ? route.continue() : route.abort()
  })
  const pageErrors = []
  page.on('pageerror', (error) => pageErrors.push(error.message))
  await page.goto(inputUrl)
  const count = await page.evaluate(() => window.__LEARNA_SCENE__?.stages?.length ?? 0)
  if (!Number.isInteger(count) || count < 1 || count > 20) {
    throw new Error('场景脚本幕数无效')
  }
  // 场景外壳加载时已经进入第 0 幕，不能先点按钮，否则会漏掉首幕。
  await page.waitForFunction(() => window.engine?.stage === 0, { timeout: 10000 })
  for (let stage = 0; stage < count; stage += 1) {
    if (stage > 0) {
      if (await page.locator('#primary').isDisabled()) {
        observations.push({ stage: stage + 1, unableToAdvance: true, pageErrors: [...pageErrors] })
        break
      }
      await page.locator('#primary').click()
    }
    const frames = []
    for (const [label, delay] of [['start', 100], ['middle', 800], ['end', 2000]]) {
      await page.waitForTimeout(delay)
      const name = `stage-${stage + 1}-${label}.png`
      await page.screenshot({ path: join(outputPath, name), fullPage: true })
      frames.push(name)
    }
    const actualStage = await page.evaluate(() => window.engine?.stage ?? null)
    observations.push({
      stage: stage + 1,
      actualStage,
      caption: await page.locator('#narrative').textContent(),
      conclusion: await page.locator('#conclusion').textContent(),
      frames,
      pageErrors: [...pageErrors],
    })
    if (actualStage !== stage) {
      observations.push({ unableToAdvance: true, expectedStage: stage, actualStage })
      break
    }
  }
} finally {
  await browser.close()
  writeFileSync(join(outputPath, 'observations.json'), JSON.stringify(observations, null, 2))
}
console.log(`已观察 ${observations.length} 条：${resolve(outputPath)}`)
