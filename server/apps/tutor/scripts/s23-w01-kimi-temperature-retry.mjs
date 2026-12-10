/** W01 Kimi 参数兼容重试：仅将温度设为供应商要求的 0.6，最多两次请求。 */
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
const hash = createHash('sha256').update(caseBytes).digest('hex')
const problem = JSON.parse(caseBytes.toString('utf8')).cases.find((item) => item.id === 'W01')
const executable = resolveBrowserExecutable(process.env)
if (!key || !baseUrl || !executable || !problem || FREE_PAGE_PROMPT_VERSION !== 'gen2-v6-result-binding' || hash !== '531d8a5ec62d5fe4de678b45577a40fb2b0c9b319f21bc1883ccabad29ecb2f3') {
  throw new Error('配置、题集、浏览器或提示版本不符合口径')
}
const authorization = '/tmp/s23-w01-kimi-parameter-retry-authorization'
mkdirSync(authorization)
const directory = mkdtempSync('/tmp/s23-w01-kimi-parameter-retry-')
writeFileSync(resolve(authorization, 'directory'), directory, { flag: 'wx' })
writeFileSync(resolve(directory, 'manifest.json'), JSON.stringify({ model, temperature: 0.6, problem, hash, promptVersion: FREE_PAGE_PROMPT_VERSION, maxRequests: 2, priorActualRequests: 4, combinedBudget: 6 }, null, 2), { flag: 'wx' })
const nativeFetch = globalThis.fetch
let calls = 0
let storageFailed = false
const ledger = resolve(directory, 'requests.jsonl')
globalThis.fetch = async (url, init) => {
  if (String(url) !== `${baseUrl}/chat/completions` || calls >= 2) {
    throw new Error('请求目标或剩余预算不符合口径')
  }
  const body = JSON.parse(String(init?.body ?? '{}'))
  if (body.model !== model) {
    throw new Error('请求模型不一致')
  }
  body.temperature = 0.6
  calls += 1
  try {
    appendFileSync(ledger, `${JSON.stringify({ call: calls, status: 'started', temperature: body.temperature })}\n`)
  } catch {
    storageFailed = true
    throw new Error('台账写入失败')
  }
  try {
    const response = await nativeFetch(url, { ...init, body: JSON.stringify(body), redirect: 'error' })
    const text = await response.clone().text()
    try {
      writeFileSync(resolve(directory, `${calls}-response.json`), text.replaceAll(key, '[已移除]'), { flag: 'wx' })
      appendFileSync(ledger, `${JSON.stringify({ call: calls, status: 'received', httpStatus: response.status })}\n`)
    } catch {
      storageFailed = true
      throw new Error('响应保存失败')
    }
    return response
  } catch (error) {
    appendFileSync(ledger, `${JSON.stringify({ call: calls, status: 'error', errorName: error?.name ?? 'Error' })}\n`)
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
    const answer = await ask(tag, input)
    try {
      writeFileSync(resolve(directory, `${calls}-${tag}.json`), JSON.stringify(answer, null, 2).replaceAll(key, '[已移除]'), { flag: 'wx' })
    } catch {
      storageFailed = true
      throw new Error('模型结果保存失败')
    }
    return answer
  }, store, (html) => browser.run(html), model)
  const started = Date.now()
  const result = await lane.generate(problem.text)
  if (storageFailed) {
    throw new Error('保存证据失败')
  }
  if (result.ok && sink.ready) {
    writeFileSync(resolve(directory, 'W01.html'), sink.ready.snapshotHtml.replaceAll(key, '[已移除]'), { flag: 'wx' })
    writeFileSync(resolve(directory, 'W01-page.json'), JSON.stringify(sink.ready.page, null, 2).replaceAll(key, '[已移除]'), { flag: 'wx' })
  }
  writeFileSync(resolve(directory, 'result.json'), JSON.stringify({ model, calls, elapsedMs: Date.now() - started, result, abandoned: sink.abandoned }, null, 2), { flag: 'wx' })
  console.log(`${model}: ${result.ok ? '程序出卡' : `不出卡 ${result.failReason}`}，实际请求 ${calls}/2；结果目录 ${directory}`)
} finally {
  globalThis.fetch = nativeFetch
  await browser.close()
}
