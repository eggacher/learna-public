/** S23 冻结题集影子基线：经真实网关与 worker，逐题最多提交一次，仅使用隔离栈。 */
import { createHash, randomUUID } from 'node:crypto'
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PrismaClient } from '../src/generated/client/index.js'
import { FREE_PAGE_PROMPT_VERSION } from '../dist/animation/freepage/prompts.js'
import { renderFreePageShellHtml } from '../dist/animation/freepage/free-page-shell.js'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const corpusPath = resolve(root, 'docs/research/S23-影子基线-题集.json')
const expectedHash = '531d8a5ec62d5fe4de678b45577a40fb2b0c9b319f21bc1883ccabad29ecb2f3'
const corpusBytes = readFileSync(corpusPath)
const corpusHash = createHash('sha256').update(corpusBytes).digest('hex')
const workDir = process.env.S23_SHADOW_WORK_DIR
const runId = process.env.S23_SHADOW_RUN_ID
const mode = process.env.S23_SHADOW_MODE
const storageRoot = process.env.TUTOR_STORAGE_DIR
if (corpusHash !== expectedHash || FREE_PAGE_PROMPT_VERSION !== 'gen2-v4-responsive-motion') {
  throw new Error('题集或生产提示版本与冻结基线不一致，拒绝调用模型')
}
if (!workDir || !runId || !['dry', 'real'].includes(mode) || !storageRoot
  || workDir !== `/tmp/learna-s23-shadow/${runId}` || storageRoot !== `${workDir}/storage/tutor`
  || process.env.GATEWAY_URL !== 'http://localhost:3300'
  || !process.env.TUTOR_DATABASE_URL?.includes('@localhost:5434/')
  || process.env.TUTOR_FREE_PAGE_ANIMATION !== 'shadow') {
  throw new Error('不是指定的隔离 shadow 栈，拒绝执行')
}
if (mode === 'real' && (process.env.TUTOR_PIPELINE !== 'llm' || process.env.TUTOR_ANIMATION_PROVIDER !== 'llm'
  || process.env.TUTOR_FREE_PAGE_MODEL !== 'deepseek-v4-1-flash-261017')) {
  throw new Error('真实模型配置不符合冻结口径')
}
if (mode === 'dry' && (process.env.TUTOR_PIPELINE !== 'fake' || process.env.TUTOR_ANIMATION_PROVIDER !== 'fake')) {
  throw new Error('预演必须全 fake')
}
const journal = resolve(workDir, 'journal.jsonl')
if (existsSync(journal)) {
  throw new Error('批次已有日志，拒绝重跑任何题目')
}
const samplesDir = resolve(workDir, 'samples')
mkdirSync(samplesDir, { recursive: true })
const prisma = new PrismaClient()
const gateway = process.env.GATEWAY_URL
const corpus = JSON.parse(corpusBytes.toString('utf8'))
const cases = mode === 'dry' ? [corpus.cases[0], corpus.cases.find((entry) => entry.id === 'N01')] : corpus.cases
const records = []
const append = (data) => appendFileSync(journal, `${JSON.stringify({ at: new Date().toISOString(), ...data })}\n`)
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

async function request(path, { token, method = 'GET', body } = {}) {
  const response = await fetch(`${gateway}/api/v1${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  })
  const payload = await response.json()
  if (!response.ok) {
    throw new Error(`HTTP_${response.status} ${typeof payload.type === 'string' ? payload.type : ''}`)
  }
  return payload
}

function readCaseLogs(messageId) {
  const logPath = resolve(workDir, 'logs/tutor.log')
  return readFileSync(logPath, 'utf8').split('\n').flatMap((line) => {
    if (!line) return []
    try {
      const record = JSON.parse(line)
      return record.messageId === messageId ? [record] : []
    } catch {
      return []
    }
  })
}

function exportStoredSnapshot(artifact, name) {
  if (!artifact?.ossKey || artifact.status !== 'READY') return null
  const source = resolve(storageRoot, artifact.ossKey)
  const inside = relative(storageRoot, source)
  if (!inside || inside.startsWith('..') || isAbsolute(inside) || !existsSync(source)) return null
  const target = resolve(samplesDir, `${name}.html`)
  copyFileSync(source, target, 0)
  return relative(workDir, target)
}

function exportFailedCandidate(calls, caseId, reason) {
  const candidates = calls.filter((call) => ['freepage-write', 'freepage-solve'].includes(call.purpose))
    .filter((call) => call.purpose === 'freepage-write').reverse()
  for (const call of candidates) {
    const content = call.responsePayload?.content
    if (typeof content !== 'string') continue
    try {
      const answer = JSON.parse(content.replace(/^```(?:json)?\s*|\s*```$/g, ''))
      if (typeof answer.html !== 'string' || typeof answer.title !== 'string') continue
      const html = renderFreePageShellHtml({ title: `未通过：${answer.title}`, problemText: `离线失败候选，仅供复核：${reason}`, pageHtml: answer.html })
      const target = resolve(samplesDir, `${caseId}-未通过候选.html`)
      writeFileSync(target, html, { flag: 'wx' })
      return relative(workDir, target)
    } catch {
      // 上游可能返回不完整 JSON 或非页面响应；无样片就如实留空。
    }
  }
  return null
}

async function waitForSession(sessionId) {
  const deadline = Date.now() + 180_000
  while (Date.now() < deadline) {
    const messages = await prisma.chatMessage.findMany({ where: { sessionId }, orderBy: { createdAt: 'asc' } })
    const child = messages.find((item) => item.role === 'CHILD')
    const assistant = messages.filter((item) => item.role === 'ASSISTANT').at(-1)
    if (child?.replyState === 'FAILED') return { child, assistant, outcome: 'REPLY_FAILED' }
    if (child?.replyState === 'COMPLETED' && assistant) return { child, assistant, outcome: 'REPLIED' }
    await sleep(500)
  }
  throw new Error('REPLY_TIMEOUT')
}

async function waitForAnimation(assistantId) {
  const deadline = Date.now() + 600_000
  const progressHistory = []
  let lastValue = ''
  while (Date.now() < deadline) {
    const assistant = await prisma.chatMessage.findUnique({ where: { messageId: assistantId } })
    if (!assistant) throw new Error('ASSISTANT_MISSING')
    const value = JSON.stringify({ state: assistant.animationState, progress: assistant.animationProgress })
    if (value !== lastValue) {
      progressHistory.push({ observedAtMs: Date.now(), state: assistant.animationState, progress: assistant.animationProgress })
      lastValue = value
    }
    if (assistant.animationState !== 'GENERATING') return { assistant, progressHistory }
    await sleep(1000)
  }
  throw new Error('ANIMATION_TIMEOUT')
}

async function runCase(entry, token, childId) {
  const startedAt = Date.now()
  const previousArtifacts = new Set((await prisma.animationArtifact.findMany({ select: { artifactId: true } })).map((item) => item.artifactId))
  const session = await request(`/children/${childId}/tutor/sessions`, { token, method: 'POST', body: { type: 'GENERAL_CHAT' } })
  append({ event: 'STARTED', id: entry.id, sessionId: session.sessionId })
  await request(`/children/${childId}/tutor/sessions/${session.sessionId}/messages`, { token, method: 'POST', body: { text: entry.text } })
  const response = await waitForSession(session.sessionId)
  if (response.outcome !== 'REPLIED') {
    return { id: entry.id, category: entry.category, outcome: response.outcome, durationMs: Date.now() - startedAt, sessionId: session.sessionId }
  }
  const { assistant, progressHistory } = await waitForAnimation(response.assistant.messageId)
  const childView = await request(`/children/${childId}/tutor/sessions/${session.sessionId}/messages`, { token })
  const visible = childView.items.find((item) => item.messageId === assistant.messageId)
  if (visible?.animationCard?.model === 'free-page') {
    throw new Error('SHADOW_EXPOSED_FREE_PAGE')
  }
  const logs = readCaseLogs(response.child.messageId)
  const shadowEvent = logs.findLast((event) => event.msg === '[tutor] animation free-page lane shadow')
  const shadowInfo = shadowEvent?.details?.[0] ?? null
  const generalEvent = logs.findLast((event) => event.msg === '[tutor] animation general lane finished')
  const abandonedEvent = logs.findLast((event) => event.msg === '[tutor] animation abandoned')
  const created = (await prisma.animationArtifact.findMany({ orderBy: { createdAt: 'asc' } })).filter((item) => !previousArtifacts.has(item.artifactId))
  const childArtifact = assistant.animationRef ? await prisma.animationArtifact.findUnique({ where: { artifactId: assistant.animationRef } }) : null
  if (childArtifact?.kind === 'free-page') {
    throw new Error('SHADOW_ATTACHED_FREE_PAGE')
  }
  const shadowArtifacts = created.filter((item) => item.kind === 'free-page')
  const shadowArtifact = shadowInfo?.artifactId
    ? await prisma.animationArtifact.findUnique({ where: { artifactId: shadowInfo.artifactId } })
    : shadowArtifacts.length === 1 ? shadowArtifacts[0] : null
  const calls = await prisma.llmCall.findMany({ where: { sessionId: session.sessionId }, orderBy: { createdAt: 'asc' } })
  let route = 'ladder-abandoned-or-unknown'
  if (shadowInfo) {
    route = 'free-page-shadow'
  } else if (childArtifact?.model === 'auto') {
    route = 'auto'
  } else if (['general-pieces', 'general-wedges'].includes(childArtifact?.model)) {
    route = 'general'
  } else if (childArtifact) {
    route = 'template-or-other-scene'
  } else if (generalEvent) {
    route = 'general-abandoned'
  } else if (!assistant.animationState) {
    route = 'not-triggered'
  }
  const shadowSample = exportStoredSnapshot(shadowArtifact, `${entry.id}-shadow`)
  const visibleSample = exportStoredSnapshot(childArtifact, `${entry.id}-visible`)
  const failedSample = shadowInfo && !shadowInfo.ok ? exportFailedCandidate(calls, entry.id, shadowInfo.failReason ?? '未知') : null
  return {
    id: entry.id, category: entry.category, interaction: entry.interaction, route, sessionId: session.sessionId,
    childMessageId: response.child.messageId, assistantMessageId: assistant.messageId,
    durationMs: Date.now() - startedAt, childAnimationState: assistant.animationState, progressHistory,
    childFailReason: assistant.animationFailReason, childCardModel: visible?.animationCard?.model ?? null,
    childArtifact: childArtifact ? { artifactId: childArtifact.artifactId, model: childArtifact.model, kind: childArtifact.kind, status: childArtifact.status, modelVersion: childArtifact.modelVersion } : null,
    shadowStartedAtMs: logs.findLast((event) => event.msg === '[tutor] animation free-page lane started')?.time ?? null,
    shadowFinishedAtMs: shadowEvent?.time ?? null, shadow: shadowInfo, shadowArtifact: shadowArtifact ? { artifactId: shadowArtifact.artifactId, status: shadowArtifact.status, verifyIssues: shadowArtifact.verifyIssues, pageMeta: shadowArtifact.pageMeta, checkReport: shadowArtifact.checkReport } : null,
    general: generalEvent?.details?.[0] ?? null, abandoned: abandonedEvent?.details?.[0] ?? null,
    observedLlmCalls: calls.length,
    calls: calls.map((call) => ({ purpose: call.purpose, status: call.status, model: call.model, latencyMs: call.latencyMs, promptTokens: call.promptTokens, completionTokens: call.completionTokens, errorSummary: call.errorSummary })),
    samples: { shadow: shadowSample, visible: visibleSample, failedCandidate: failedSample },
  }
}

try {
  append({ event: 'BATCH_STARTED', runId, mode, corpusHash, promptVersion: FREE_PAGE_PROMPT_VERSION })
  const username = `s23shadow_${randomUUID().replaceAll('-', '').slice(0, 14)}`
  const auth = await request('/auth/register', { method: 'POST', body: { username, password: `S23-${randomUUID()}-Aa1` } })
  const child = await request('/children', { token: auth.accessToken, method: 'POST', body: { nickname: '影子合成账号', gradeLevel: 'GRADE_4' } })
  for (const entry of cases) {
    const caseStartedAt = Date.now()
    try {
      const result = await runCase(entry, auth.accessToken, child.childId)
      records.push(result)
      append({ event: 'FINISHED', ...result })
      console.log(`${entry.id}: ${result.childAnimationState ?? result.outcome ?? 'NO_ANIMATION'} / shadow=${result.shadow?.ok ?? '未进入'} / ${(result.durationMs / 1000).toFixed(1)}s`)
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'UNKNOWN'
      const result = { id: entry.id, category: entry.category, interaction: entry.interaction, outcome: 'RUNNER_ERROR', error: reason, durationMs: Date.now() - caseStartedAt }
      records.push(result)
      append({ event: 'ERROR', ...result })
      console.error(`${entry.id}: 记录中断 ${reason}；不重跑此题`)
      if (reason.startsWith('SHADOW_')) throw error
    }
  }
  append({ event: 'BATCH_FINISHED', completed: records.length, expected: cases.length })
  writeFileSync(resolve(workDir, 'results.json'), JSON.stringify({ runId, mode, corpusHash, promptVersion: FREE_PAGE_PROMPT_VERSION, records }, null, 2), { flag: 'wx' })
} finally {
  await prisma.$disconnect()
}
