/** S23 步 9 隔离复测：四题各跑一次真实自由页道，实际 HTTP 请求最多十二次。 */
import { createHash } from 'node:crypto'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { loadEnv } from '@server/http'
import { createFreePageLane } from '../dist/animation/freepage/freepage-lane.js'
import { createFreePageAsk, FREE_PAGE_PROMPT_VERSION } from '../dist/animation/freepage/prompts.js'
import { createPlaywrightRunner, resolveBrowserExecutable } from '../dist/animation/freepage/browser.js'

loadEnv()
const model = 'deepseek-v4-1-flash-261017'
const expectedVersion = 'gen2-v5-math-recheck'
const ids = ['Q01', 'Q02', 'W01', 'F02']
const expectedHash = '531d8a5ec62d5fe4de678b45577a40fb2b0c9b319f21bc1883ccabad29ecb2f3'
const repository = resolve(import.meta.dirname, '../../../..')
const caseBytes = readFileSync(resolve(repository, 'docs/research/S23-影子基线-题集.json'))
const caseHash = createHash('sha256').update(caseBytes).digest('hex')
const cases = JSON.parse(caseBytes.toString('utf8')).cases
const problems = ids.map((id) => cases.find((item) => item.id === id))
const executablePath = resolveBrowserExecutable(process.env)
const key = process.env.VISION_API_KEY
const baseUrl = (process.env.VISION_BASE_URL ?? 'https://api.deepseek.com').replace(/\/$/, '')
if (caseHash !== expectedHash || FREE_PAGE_PROMPT_VERSION !== expectedVersion || problems.some((item) => !item) || !executablePath || !key) {
  throw new Error('题集、提示版本、浏览器或模型凭据不符合冻结口径')
}

// 本轮授权不可复用；中断后也不能更换目录擅自重跑。
const authorizationDirectory = '/tmp/s23-step9-real-authorization-20261127'
mkdirSync(authorizationDirectory)
const directory = mkdtempSync('/tmp/s23-step9-real-')
writeFileSync(resolve(authorizationDirectory, 'directory'), directory, { flag: 'wx' })
writeFileSync(resolve(directory, 'manifest.json'), JSON.stringify({
  model, promptVersion: FREE_PAGE_PROMPT_VERSION, caseHash, ids,
  maxRequests: 12, maxRequestsPerCase: 3,
  problems: problems.map(({ id, text }) => ({ id, text })),
}, null, 2), { flag: 'wx' })

let actualCalls = 0
let caseCalls = 0
let currentCase = ''
let fatalStorageError = false
const nativeFetch = globalThis.fetch
const ledgerPath = resolve(directory, 'requests.jsonl')

/** 按实际 HTTP 请求计数，而不是仅按模型调用包装次数计数。 */
globalThis.fetch = async (url, init) => {
  if (String(url) !== `${baseUrl}/chat/completions` || actualCalls >= 12 || caseCalls >= 3) {
    throw new Error('请求目标或预算不符合冻结口径')
  }
  const body = JSON.parse(String(init?.body ?? '{}'))
  if (body.model !== model) {
    throw new Error('实际请求模型与冻结口径不一致')
  }
  actualCalls += 1
  caseCalls += 1
  const callId = `${currentCase}-${caseCalls}`
  try {
    appendFileSync(ledgerPath, `${JSON.stringify({ callId, status: 'started' })}\n`)
  } catch {
    fatalStorageError = true
    throw new Error('请求台账写入失败')
  }
  try {
    const response = await nativeFetch(url, { ...init, redirect: 'error' })
    const responseText = await response.clone().text()
    // 供应商可能在响应中回显配置；落盘前移除密钥。
    try {
      writeFileSync(resolve(directory, `${callId}-response.json`), responseText.replaceAll(key, '[已移除]'), { flag: 'wx' })
      appendFileSync(ledgerPath, `${JSON.stringify({ callId, status: 'received', httpStatus: response.status })}\n`)
    } catch {
      fatalStorageError = true
      throw new Error('模型响应写入失败')
    }
    return response
  } catch (error) {
    try {
      appendFileSync(ledgerPath, `${JSON.stringify({ callId, status: 'error', errorName: error?.name ?? 'Error' })}\n`)
    } catch {
      fatalStorageError = true
    }
    throw error
  }
}

function createMemoryStore(sink) {
  return {
    async claimOrCreate(fingerprint) {
      return { kind: 'CLAIMED', artifactId: `s23_${fingerprint}` }
    },
    async markReadyFreePage(artifactId, fingerprint, snapshotHtml, page) {
      sink.ready = { artifactId, fingerprint, snapshotHtml, page }
    },
    async markAbandoned(artifactId, issues) {
      sink.abandoned = { artifactId, issues }
    },
  }
}

const browser = createPlaywrightRunner(executablePath)
const askModel = createFreePageAsk(model)
const rows = []
try {
  for (const problem of problems) {
    currentCase = problem.id
    caseCalls = 0
    const sink = { ready: null, abandoned: null }
    const lane = createFreePageLane(async (tag, input) => {
      const answer = await askModel(tag, input)
      try {
        writeFileSync(resolve(directory, `${problem.id}-${caseCalls}-${tag}.json`), JSON.stringify(answer, null, 2), { flag: 'wx' })
      } catch {
        fatalStorageError = true
        throw new Error('模型结果写入失败')
      }
      return answer
    }, createMemoryStore(sink), (html) => browser.run(html), model)
    const startedAt = Date.now()
    const result = await lane.generate(problem.text)
    if (fatalStorageError) {
      throw new Error('保存证据失败，停止本批')
    }
    if (result.llmCalls !== caseCalls) {
      throw new Error(`${problem.id} 模型包装调用与实际请求数量不一致，停止本批`)
    }
    if (result.ok) {
      if (!sink.ready || sink.ready.artifactId !== result.artifactId || sink.ready.page.title !== result.title) {
        throw new Error(`${problem.id} 产物与结果不一致，停止本批`)
      }
      writeFileSync(resolve(directory, `${problem.id}.html`), sink.ready.snapshotHtml, { flag: 'wx' })
      writeFileSync(resolve(directory, `${problem.id}-page.json`), JSON.stringify(sink.ready.page, null, 2), { flag: 'wx' })
    }
    const row = { id: problem.id, actualRequests: caseCalls, elapsedMs: Date.now() - startedAt, result, abandoned: sink.abandoned }
    writeFileSync(resolve(directory, `${problem.id}-result.json`), JSON.stringify(row, null, 2), { flag: 'wx' })
    rows.push(row)
    console.log(`${problem.id}: ${result.ok ? '程序出卡' : `不出卡 ${result.failReason}`}，实际请求 ${caseCalls} 次，${row.elapsedMs}ms`)
  }
  writeFileSync(resolve(directory, 'results.json'), JSON.stringify({ model, actualCalls, rows }, null, 2), { flag: 'wx' })
  console.log(`批次目录 ${directory}；实际模型请求 ${actualCalls}/12`)
} finally {
  globalThis.fetch = nativeFetch
  await browser.close()
}
