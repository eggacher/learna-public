/** S23 隔离探索：Kimi 对 W01 使用候选字幕提示，最多三次真实请求。 */
import { createHash } from 'node:crypto'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { loadEnv } from '@server/http'
import { createFreePageLane } from '../dist/animation/freepage/freepage-lane.js'
import { createFreePageAsk, FREE_PAGE_PROMPT_VERSION } from '../dist/animation/freepage/prompts.js'
import { createPlaywrightRunner, resolveBrowserExecutable } from '../dist/animation/freepage/browser.js'

loadEnv()
const model = 'kimi-k3-1-pro-261024'
const key = process.env.VISION_API_KEY
const baseUrl = (process.env.VISION_BASE_URL ?? '').replace(/\/$/, '')
const root = resolve(import.meta.dirname, '../../../..')
const caseBytes = readFileSync(resolve(root, 'docs/research/S23-影子基线-题集.json'))
const caseHash = createHash('sha256').update(caseBytes).digest('hex')
const problem = JSON.parse(caseBytes.toString('utf8')).cases.find((item) => item.id === 'W01')
const executable = resolveBrowserExecutable(process.env)
const addition = '每个数值结论至少有一幕讲解词直接、肯定地说出完整结果和单位；同一幕可以同时说明多个结论。承载这些结论的整幕讲解词中，避免出现「不、没、错、非、假、≠、!=」，包括与答案无关的用法，例如“面积不变”。其他幕如果讲解确实需要否定或纠错，仍应真实说明，不能为了避开这些词而改变数学含义或隐瞒错误；将结论另放在没有上述词的讲解词中即可。不要为了满足这条而省略必要讲解、编造数据或违反分幕数量与每幕字数限制。'
if (!key || !baseUrl || !executable || !problem || FREE_PAGE_PROMPT_VERSION !== 'gen2-v6-result-binding' || caseHash !== '531d8a5ec62d5fe4de678b45577a40fb2b0c9b319f21bc1883ccabad29ecb2f3') {
  throw new Error('配置、题集、浏览器或提示版本不符合冻结口径')
}
const marker = '/tmp/s23-w01-kimi-caption-prompt-authorization'
mkdirSync(marker)
const directory = mkdtempSync('/tmp/s23-w01-kimi-caption-prompt-')
writeFileSync(resolve(marker, 'directory'), directory, { flag: 'wx' })
writeFileSync(resolve(directory, 'manifest.json'), JSON.stringify({ model, temperature: 0.6, problem, caseHash, productionPromptVersion: FREE_PAGE_PROMPT_VERSION, experimentalAddition: addition, maxRequests: 3, isolation: '仅请求级追加提示；不修改生产提示与检查' }, null, 2), { flag: 'wx' })
const nativeFetch = globalThis.fetch
let calls = 0
let storageFailed = false
let activeTag = ''
const ledger = resolve(directory, 'requests.jsonl')
globalThis.fetch = async (url, init) => {
  if (String(url) !== `${baseUrl}/chat/completions` || calls >= 3) {
    throw new Error('请求目标或额度不符')
  }
  const body = JSON.parse(String(init?.body ?? '{}'))
  if (body.model !== model || !Array.isArray(body.messages)) {
    throw new Error('请求模型或结构不符')
  }
  const system = body.messages.find((entry) => entry.role === 'system')
  if (!system || typeof system.content !== 'string') {
    throw new Error('缺少系统提示')
  }
  if (activeTag === 'write' || activeTag === 'rewrite') {
    if (!system.content.startsWith('【gen-write】')) {
      throw new Error('写页面系统提示不符')
    }
    system.content += `\n\n【字幕表达补充，隔离研究】\n${addition}`
  } else if (activeTag !== 'solve' || !system.content.startsWith('【gen-solve】')) {
    throw new Error('模型调用阶段不符')
  }
  body.temperature = 0.6
  calls += 1
  try {
    appendFileSync(ledger, `${JSON.stringify({ call: calls, tag: activeTag, temperature: 0.6, addition: activeTag !== 'solve', status: 'started' })}\n`)
  } catch {
    storageFailed = true
    throw new Error('请求台账写入失败')
  }
  try {
    const response = await nativeFetch(url, { ...init, body: JSON.stringify(body), redirect: 'error' })
    const text = await response.clone().text()
    try {
      writeFileSync(resolve(directory, `${calls}-response.json`), text.replaceAll(key, '[已移除]'), { flag: 'wx' })
      appendFileSync(ledger, `${JSON.stringify({ call: calls, tag: activeTag, status: 'received', httpStatus: response.status })}\n`)
    } catch {
      storageFailed = true
      throw new Error('响应保存失败')
    }
    return response
  } catch (error) {
    appendFileSync(ledger, `${JSON.stringify({ call: calls, tag: activeTag, status: 'error', errorName: error?.name ?? 'Error' })}\n`)
    throw error
  }
}
const sink = { ready: null, abandoned: null }
const store = {
  async claimOrCreate(fingerprint) { return { kind: 'CLAIMED', artifactId: `s23_${fingerprint}` } },
  async markReadyFreePage(artifactId, fingerprint, snapshotHtml, page) { sink.ready = { artifactId, fingerprint, snapshotHtml, page } },
  async markAbandoned(artifactId, issues) { sink.abandoned = { artifactId, issues } },
}
const browser = createPlaywrightRunner(executable)
try {
  const ask = createFreePageAsk(model)
  const lane = createFreePageLane(async (tag, input) => {
    activeTag = tag
    const answer = await ask(tag, input)
    try {
      writeFileSync(resolve(directory, `${calls}-${tag}.json`), JSON.stringify(answer, null, 2).replaceAll(key, '[已移除]'), { flag: 'wx' })
    } catch {
      storageFailed = true
      throw new Error('模型结果保存失败')
    }
    return answer
  }, store, (html) => browser.run(html), model)
  const start = Date.now()
  const result = await lane.generate(problem.text)
  if (storageFailed || result.llmCalls !== calls) {
    throw new Error('证据保存失败或实际请求数不一致')
  }
  if (result.ok) {
    if (!sink.ready || sink.ready.artifactId !== result.artifactId) {
      throw new Error('READY 产物与结果不一致')
    }
    writeFileSync(resolve(directory, 'W01.html'), sink.ready.snapshotHtml.replaceAll(key, '[已移除]'), { flag: 'wx' })
    writeFileSync(resolve(directory, 'W01-page.json'), JSON.stringify(sink.ready.page, null, 2).replaceAll(key, '[已移除]'), { flag: 'wx' })
  }
  writeFileSync(resolve(directory, 'result.json'), JSON.stringify({ model, calls, elapsedMs: Date.now() - start, result, abandoned: sink.abandoned }, null, 2), { flag: 'wx' })
  console.log(`${model}: ${result.ok ? '程序 READY' : `不出卡 ${result.failReason}`}，实际请求 ${calls}/3；目录 ${directory}`)
} finally {
  globalThis.fetch = nativeFetch
  await browser.close()
}
