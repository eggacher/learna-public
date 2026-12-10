/** 离线截取可信外壳各幕播放中和完成后的画面，供人工复核；不参与生产出卡。 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'

const inputPath = process.argv[2]
const outputPath = process.argv[3]
if (!inputPath || !outputPath) {
  throw new Error('用法：node scripts/freepage-capture-review.mjs 外壳HTML 输出目录')
}
mkdirSync(outputPath, { recursive: true })
const inputUrl = pathToFileURL(resolve(inputPath)).href
const browser = await chromium.launch({ headless: true })
const observations = []
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 850 } })
  await page.route('**/*', (route) => {
    const url = route.request().url()
    return url === inputUrl ? route.continue() : route.abort()
  })
  const pageErrors = []
  page.on('pageerror', (error) => pageErrors.push(error.message))
  await page.goto(inputUrl)
  await page.waitForFunction(() => !document.querySelector('#next').disabled, { timeout: 10000 })
  for (let stage = 0; stage < 8; stage += 1) {
    const frames = []
    for (const [label, delay] of [['start', 100], ['middle', 800], ['end', 2000]]) {
      await page.waitForTimeout(delay)
      const name = `stage-${stage + 1}-${label}.png`
      await page.screenshot({ path: join(outputPath, name), fullPage: true })
      frames.push(name)
    }
    observations.push({ stage: stage + 1, caption: await page.locator('#caption').textContent(), frames, pageErrors: [...pageErrors], errorText: await page.locator('#pagefail').textContent() })
    if (await page.locator('#next').isDisabled()) {
      break
    }
    await page.locator('#next').click()
  }
} finally {
  await browser.close()
  writeFileSync(join(outputPath, 'observations.json'), JSON.stringify(observations, null, 2))
}
console.log(`已保存 ${observations.length} 幕：${resolve(outputPath)}`)
