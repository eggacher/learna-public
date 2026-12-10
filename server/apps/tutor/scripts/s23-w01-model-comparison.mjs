/** W01 两模型隔离对照：同题同流程各一次，整批最多六次真实请求。 */
import { createHash } from 'node:crypto'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { loadEnv } from '@server/http'
import { createFreePageLane } from '../dist/animation/freepage/freepage-lane.js'
import { createFreePageAsk, FREE_PAGE_PROMPT_VERSION } from '../dist/animation/freepage/prompts.js'
import { createPlaywrightRunner, resolveBrowserExecutable } from '../dist/animation/freepage/browser.js'

loadEnv()
const models = ['kimi-k3-1-pro-261024', 'deepseek-v4-1-flash-261017']
const baseUrl = (process.env.VISION_BASE_URL ?? '').replace(/\/$/, '')
const key = process.env.VISION_API_KEY
const repository = resolve(import.meta.dirname, '../../../..')
const caseBytes = readFileSync(resolve(repository, 'docs/research/S23-影子基线-题集.json'))
const caseHash = createHash('sha256').update(caseBytes).digest('hex')
const problem = JSON.parse(caseBytes.toString('utf8')).cases.find((item) => item.id === 'W01')
const executable = resolveBrowserExecutable(process.env)
if (!key || !baseUrl || !executable || !problem || FREE_PAGE_PROMPT_VERSION !== 'gen2-v6-result-binding' || caseHash !== '531d8a5ec62d5fe4de678b45577a40fb2b0c9b319f21bc1883ccabad29ecb2f3') {
  throw new Error('模型配置、浏览器、提示版本或题集不符合口径')
}

// 一次性标记避免中断后误重复产生费用。
const authorization = '/tmp/s23-w01-kimi-flash-comparison-authorization'
mkdirSync(authorization)
const directory = mkdtempSync('/tmp/s23-w01-kimi-flash-')
writeFileSync(resolve(authorization, 'directory'), directory, { flag: 'wx' })
writeFileSync(resolve(directory, 'manifest.json'), JSON.stringify({ models, promptVersion: FREE_PAGE_PROMPT_VERSION, caseHash, problem, maxRequests: 6, maxRequestsPerModel: 3 }, null, 2), { flag: 'wx' })

const nativeFetch = globalThis.fetch
let totalCalls = 0
let modelCalls = 0
let currentModel = ''
let storageFailed = false
const ledger = resolve(directory, 'requests.jsonl')
globalThis.fetch = async (url, init) => {
  if (String(url) !== `${baseUrl}/chat/completions` || totalCalls >= 6 || modelCalls >= 3) {
    throw new Error('请求目标或预算不符合口径')
  }
  const body = JSON.parse(String(init?.body ?? '{}'))
  if (body.model !== currentModel) {
    throw new Error('请求模型不一致')
  }
  totalCalls += 1
  modelCalls += 1
  const id = `${currentModel}-${modelCalls}`
  try {
    appendFileSync(ledger, `${JSON.stringify({ id, status: 'started' })}\n`)
  } catch {
    storageFailed = true
    throw new Error('请求台账写入失败')
  }
  try {
    const response = await nativeFetch(url, { ...init, redirect: 'error' })
    const text = await response.clone().text()
    try {
      writeFileSync(resolve(directory, `${id}-response.json`), text.replaceAll(key, '[已移除]'), { flag: 'wx' })
      appendFileSync(ledger, `${JSON.stringify({ id, status: 'received', httpStatus: response.status })}\n`)
    } catch {
      storageFailed = true
      throw new Error('响应保存失败')
    }
    return response
  } catch (error) {
    appendFileSync(ledger, `${JSON.stringify({ id, status: 'error', errorName: error?.name ?? 'Error' })}\n`)
    throw error
  }
}

function memoryStore(sink) {
  return {
    async claimOrCreate(fingerprint) { return { kind: 'CLAIMED', artifactId: `s23_${fingerprint}` } },
    async markReadyFreePage(artifactId, fingerprint, snapshotHtml, page) { sink.ready = { artifactId, fingerprint, snapshotHtml, page } },
    async markAbandoned(artifactId, issues) { sink.abandoned = { artifactId, issues } },
  }
}

const browser = createPlaywrightRunner(executable)
const rows = []
try {
  for (const model of models) {
    currentModel = model
    modelCalls = 0
    const sink = { ready: null, abandoned: null }
    const askModel = createFreePageAsk(model)
    const lane = createFreePageLane(async (tag, input) => {
      const answer = await askModel(tag, input)
      try {
        writeFileSync(resolve(directory, `${model}-${modelCalls}-${tag}.json`), JSON.stringify(answer, null, 2).replaceAll(key, '[已移除]'), { flag: 'wx' })
      } catch {
        storageFailed = true
        throw new Error('模型结果保存失败')
      }
      return answer
    }, memoryStore(sink), (html) => browser.run(html), model)
    const start = Date.now()
    const result = await lane.generate(problem.text)
    if (storageFailed || result.llmCalls !== modelCalls) {
      throw new Error('证据保存失败或请求计数不一致，停止本批')
    }
    if (result.ok) {
      if (!sink.ready || sink.ready.artifactId !== result.artifactId) {
        throw new Error('产物与运行结果不一致')
      }
      writeFileSync(resolve(directory, `${model}.html`), sink.ready.snapshotHtml.replaceAll(key, '[已移除]'), { flag: 'wx' })
      writeFileSync(resolve(directory, `${model}-page.json`), JSON.stringify(sink.ready.page, null, 2).replaceAll(key, '[已移除]'), { flag: 'wx' })
    }
    const row = { model, requests: modelCalls, elapsedMs: Date.now() - start, result, abandoned: sink.abandoned }
    writeFileSync(resolve(directory, `${model}-result.json`), JSON.stringify(row, null, 2), { flag: 'wx' })
    rows.push(row)
    console.log(`${model}: ${result.ok ? '程序出卡' : `不出卡 ${result.failReason}`}，请求 ${modelCalls} 次，耗时 ${row.elapsedMs}ms`)
  }
  writeFileSync(resolve(directory, 'results.json'), JSON.stringify({ totalCalls, rows }, null, 2), { flag: 'wx' })
  console.log(`结果目录 ${directory}；模型请求 ${totalCalls}/6`)
} finally {
  globalThis.fetch = nativeFetch
  await browser.close()
}
