/**
 * S16 回放：把产线已完成报告的原图在本机栈（新代码 + 真模型）重跑一遍，
 * 对比逐题判定一致性与总耗时。前置：dev:llm 栈已起、GPU 隧道 31888 已通、
 * /tmp/learna-replay/ 下有 replay-fetch-images.mjs 拉好的原图。
 * 用法：node scripts/replay-run.mjs
 */
import { readFileSync } from 'node:fs'

const GATEWAY = 'http://localhost:3000'
// 可传 reportId 前缀只回放指定报告：node scripts/replay-run.mjs 01M7A5SJ
const onlyPrefix = process.argv[2]
const REPORTS = readFileSync('/tmp/replay-images.jsonl', 'utf8')
  .split('\n').filter((line) => line.trim() !== '').map((line) => JSON.parse(line))
  .filter((report) => !onlyPrefix || report.reportId.startsWith(onlyPrefix))
const PROD_FRAMES = readFileSync('/tmp/replay-frames.jsonl', 'utf8')
  .split('\n').filter((line) => line.trim() !== '').map((line) => JSON.parse(line))

const username = `replay${Date.now().toString(36)}`
const password = 'replay-secret-1'

async function api(path, options = {}) {
  const response = await fetch(`${GATEWAY}${path}`, options)
  const body = await response.json().catch(() => ({}))
  return { status: response.status, body }
}

const auth = { 'content-type': 'application/json' }

// --- 家长账号与孩子（随机用户名隔离数据） ---
const registered = await api('/api/v1/auth/register', {
  method: 'POST',
  headers: auth,
  body: JSON.stringify({ username, password }),
})
if (registered.status !== 201) throw new Error(`注册失败 ${registered.status} ${JSON.stringify(registered.body)}`)
const token = registered.body.accessToken
const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' }

const child = await api('/api/v1/children', {
  method: 'POST',
  headers,
  body: JSON.stringify({ nickname: '回放', gradeLevel: 'GRADE_4' }),
})
if (child.status !== 201) throw new Error(`建孩子失败 ${child.status} ${JSON.stringify(child.body)}`)
const childId = child.body.childId ?? child.body.id

// --- 逐张回放：上传 → 建报告 → 轮询到终态 ---
const results = []
for (const report of REPORTS) {
  const image = readFileSync(`/tmp/learna-replay/${report.reportId}.jpg`)
  const form = new FormData()
  form.append('image', new Blob([image], { type: report.contentType }), 'page.jpg')
  const upload = await fetch(`${GATEWAY}/api/v1/children/${childId}/grading-images`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}` },
    body: form,
  })
  if (upload.status !== 201) throw new Error(`上传失败 ${upload.status}`)
  const { imageId } = await upload.json()

  const startedAt = Date.now()
  const created = await api(`/api/v1/children/${childId}/grading-reports`, {
    method: 'POST',
    headers: { ...headers, 'idempotency-key': `replay-${report.reportId}` },
    body: JSON.stringify({ imageId, subject: report.subject }),
  })
  if (created.status !== 201) throw new Error(`建报告失败 ${created.status} ${JSON.stringify(created.body)}`)
  const { reportId } = created.body

  let detail = null
  const deadline = startedAt + 240_000
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 2000))
    const current = await api(`/api/v1/children/${childId}/grading-reports/${reportId}`, { headers })
    if (current.body?.status === 'COMPLETED' || current.body?.status === 'FAILED') {
      detail = current.body
      break
    }
  }
  if (!detail) throw new Error(`${report.reportId} 轮询超时（4 分钟未到终态）`)

  const elapsedSec = Math.round((Date.now() - startedAt) / 100) / 10
  const frames = detail.frames ?? []
  results.push({ prodReportId: report.reportId, reportId, status: detail.status, elapsedSec, frames })
  console.log(`[replay] ${report.reportId} -> ${detail.status}, ${frames.length} 题, ${elapsedSec}s`)
}

// --- 对比：按 frameIndex 对齐，只比判定 ---
console.log('\n===== 判定对比（产线 vs 回放）=====')
let mismatch = 0
for (const result of results) {
  const prod = PROD_FRAMES
    .filter((frame) => frame.reportId === result.prodReportId)
    .sort((a, b) => a.frameIndex - b.frameIndex)
  console.log(`\n报告 ${result.prodReportId}（${result.status}，${result.elapsedSec}s）：`)
  for (let index = 0; index < Math.max(prod.length, result.frames.length); index += 1) {
    const prodResult = prod[index]?.result ?? '(缺)'
    const replayResult = result.frames[index]?.result ?? '(缺)'
    const same = prodResult === replayResult ? '✓' : '✗'
    if (prodResult !== replayResult) mismatch += 1
    console.log(`  ${same} [#${index}] 产线=${prodResult} 回放=${replayResult}  ${prod[index]?.question?.slice(0, 24) ?? ''}`)
  }
}
console.log(`\n===== 汇总：${results.length} 份报告，判定不一致 ${mismatch} 处 =====`)
