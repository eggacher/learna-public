/** 离线核对模型对象声明与 SVG 标识：只检查标识存在性，不证明对象语义或数学关系。 */
import { readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { resolveBrowserExecutable } from '../dist/animation/freepage/browser.js'

const [htmlPath, answerPath, outputPath] = process.argv.slice(2)
if (!htmlPath || !answerPath || !outputPath) {
  throw new Error('用法：node scripts/freepage-object-evidence-check.mjs 外壳HTML 模型JSON 输出JSON')
}
const evidence = JSON.parse(readFileSync(resolve(answerPath), 'utf8')).visualEvidence
if (!evidence || !Array.isArray(evidence.objects) || !Array.isArray(evidence.stages)) {
  throw new Error('模型未提供对象和分幕声明；无法核对')
}
const objectIds = evidence.objects.map((item) => item.id)
if (objectIds.some((id) => typeof id !== 'string' || !id.trim()) || new Set(objectIds).size !== objectIds.length) {
  throw new Error('对象声明的 ID 为空、类型错误或重复；无法核对')
}
const stageMap = new Map()
for (const item of evidence.stages) {
  if (!Number.isInteger(item.stage) || item.stage < 0 || item.stage >= 8 || stageMap.has(item.stage) || !Array.isArray(item.visibleObjectIds)) {
    throw new Error('分幕声明无效、重复或缺少对象列表；无法核对')
  }
  if (item.visibleObjectIds.some((id) => typeof id !== 'string' || !objectIds.includes(id)) || new Set(item.visibleObjectIds).size !== item.visibleObjectIds.length) {
    throw new Error('分幕声明包含未登记或重复对象；无法核对')
  }
  stageMap.set(item.stage, item)
}
const executablePath = resolveBrowserExecutable(process.env)
if (!executablePath) {
  throw new Error('找不到浏览器，无法核对')
}
const inputUrl = pathToFileURL(realpathSync(resolve(htmlPath))).href
const browser = await chromium.launch({ executablePath, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] })
const stages = []
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 850 } })
  await page.route('**/*', (route) => {
    return route.request().url() === inputUrl ? route.continue() : route.abort()
  })
  await page.goto(inputUrl)
  await page.waitForFunction(() => !document.querySelector('#next').disabled, { timeout: 10000 })
  const frame = page.frames()[1]
  if (!frame) {
    throw new Error('外壳没有内嵌页面')
  }
  for (let stage = 0; stage < 8; stage += 1) {
    await page.waitForTimeout(3000)
    const visibleIds = await frame.evaluate(() => {
      const found = new Set()
      for (const element of document.querySelectorAll('svg [data-learna-object]')) {
        const box = element.getBoundingClientRect()
        let hidden = false
        for (let ancestor = element; ancestor; ancestor = ancestor.parentElement) {
          const style = getComputedStyle(ancestor)
          if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
            hidden = true
            break
          }
        }
        // 水平或竖直 SVG 线段包围盒有一边为零，仍可能有可见描边。
        const style = getComputedStyle(element)
        const hasExtent = box.width > 0 && box.height > 0
          || element.tagName.toLowerCase() === 'line' && (box.width > 0 || box.height > 0) && style.stroke !== 'none'
        if (!hidden && hasExtent) {
          found.add(element.getAttribute('data-learna-object'))
        }
      }
      return [...found].filter((id) => typeof id === 'string' && id.length > 0).sort()
    })
    const declared = stageMap.get(stage)
    const expected = declared ? [...declared.visibleObjectIds].sort() : null
    stages.push({
      stage,
      caption: await page.locator('#caption').textContent(),
      statement: declared?.statement ?? null,
      declared: expected,
      observed: visibleIds,
      missing: expected ? expected.filter((id) => !visibleIds.includes(id)) : null,
      unexpected: visibleIds.filter((id) => !objectIds.includes(id)),
      pageError: await page.locator('#pagefail').textContent(),
    })
    if (await page.locator('#next').isDisabled()) {
      break
    }
    await page.locator('#next').click()
  }
} finally {
  await browser.close()
}
const unmatchedDeclaredStages = [...stageMap.keys()].filter((stage) => stage >= stages.length)
writeFileSync(resolve(outputPath), JSON.stringify({ htmlPath, answerPath, objectIds, stages, unmatchedDeclaredStages }, null, 2), { flag: 'wx' })
console.log(`已核对 ${stages.length} 幕，结果写入 ${resolve(outputPath)}；仅核对标识，不判语义。`)
