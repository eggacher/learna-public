/** 离线视觉复核试验：仅发送明确列出的合成截图，不接生产放行，不把人工标签发给模型。 */
import { readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, relative, resolve } from 'node:path'
import { loadEnv } from '@server/http'
import { callChatCompletion } from '../dist/tutor/pipeline/providers/llm-chat.js'

const [manifestPath, outputPath] = process.argv.slice(2)
if (!manifestPath || !outputPath) {
  throw new Error('用法：node scripts/freepage-visual-review-experiment.mjs 合成截图清单 输出JSON')
}
loadEnv()
const model = process.env.VISION_MODEL?.trim()
if (!model) {
  throw new Error('缺少 VISION_MODEL，不能进行离线视觉复核')
}
const manifestRealPath = realpathSync(resolve(manifestPath))
const imageDirectory = dirname(manifestRealPath)
const manifest = JSON.parse(readFileSync(manifestRealPath, 'utf8'))
if (!Array.isArray(manifest.cases) || manifest.cases.length < 1 || manifest.cases.length > 8) {
  throw new Error('试验清单应包含 1–8 个合成案例')
}
const results = []
for (const entry of manifest.cases) {
  if (typeof entry.id !== 'string' || !Array.isArray(entry.images) || entry.images.length !== 3) {
    throw new Error('每个案例必须有编号和三张截图')
  }
  const images = entry.images.map((imagePath) => {
    if (typeof imagePath !== 'string' || !imagePath.toLowerCase().endsWith('.png')) {
      throw new Error('只允许使用清单目录下的 PNG 截图')
    }
    const absolutePath = realpathSync(resolve(imageDirectory, imagePath))
    const inside = relative(imageDirectory, absolutePath)
    if (!inside || inside.startsWith('..') || isAbsolute(inside)) {
      throw new Error('截图不得位于清单目录之外')
    }
    const data = readFileSync(absolutePath)
    if (data.length > 2_000_000) {
      throw new Error('单张截图超过离线试验大小限制')
    }
    return { mimeType: 'image/png', base64: data.toString('base64') }
  })
  const started = Date.now()
  try {
    const content = await callChatCompletion({
      model,
      purpose: 's23-offline-synthetic-visual-eval',
      timeoutMs: 90_000,
      temperature: 0,
      jsonMode: true,
      system: '你是数学教学动画的独立视觉审查员，只输出 JSON：{"verdict":"pass|fail|uncertain","observations":["画面可见事实"],"issues":["可见矛盾"],"uncertainties":["不能确认的事实"]}。三张图是同一幕播放过程，不要假设截图间一定存在运动。仅判断当前字幕所需的可见空间或数量关系，不判断整道题、全页、音频和安全。不能把字幕作为画面正确的证据；对象身份、数量、关系无法清楚辨认时必须 uncertain。不要推断看不见的过程，不要因单独的锯齿边就断言有限分割的近似图错误。',
      user: '请根据按时间排序的三张截图，判断当前幕画面能否支持当前字幕的空间或数量关系。请区分看见的事实、可见矛盾、证据不足。',
      images,
    })
    const answer = JSON.parse(content.replace(/^```(?:json)?\s*|\s*```$/g, ''))
    results.push({ id: entry.id, elapsedMs: Date.now() - started, answer })
    console.log(`${entry.id}: ${answer.verdict ?? '无判定'} · ${Date.now() - started}ms`)
  } catch (error) {
    const reason = error && typeof error === 'object' && 'reason' in error ? String(error.reason) : 'REVIEW_ERROR'
    results.push({ id: entry.id, elapsedMs: Date.now() - started, error: reason })
    console.log(`${entry.id}: 调用失败 ${reason}`)
  }
}
writeFileSync(resolve(outputPath), JSON.stringify({ model, results }, null, 2), { flag: 'wx' })
