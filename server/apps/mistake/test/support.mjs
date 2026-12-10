/**
 * 错题服务集成测试的共用辅助：真实网关链路 + 随机账号隔离数据。
 * 报告与题框直接由本文件的 db 造（真实链路依赖 S4 处理进程，测试里关掉），
 * 与 S4 集成测试同一做法：只验证「错题服务如何读批改数据」，不重测批改本身。
 */
import { readFileSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { PrismaClient } from '../../grading/src/generated/client/index.js'
import { PrismaClient as MistakePrismaClient } from '../src/generated/client/index.js'
import { loadEnv } from '@server/http'

loadEnv()

const here = dirname(fileURLToPath(import.meta.url))
export const fixtures = join(here, 'fixtures')
export const gateway = process.env.GATEWAY_URL ?? 'http://localhost:3000'
/** 错题服务直连地址：内部接口（索引重建、重分类）不经网关。 */
export const mistakeUrl = process.env.MISTAKE_URL ?? 'http://localhost:3004'
/** 批改库：用于造报告与题框（测试环境关掉了 S4 处理进程）。 */
export const db = new PrismaClient()
/** 错题库：用于验证后台状态与恢复，不经接口。 */
export const mistakeDb = new MistakePrismaClient()

const password = 'test-password-123'

export async function request(path, { token, method = 'GET', body, headers = {} } = {}) {
  const response = await fetch(gateway + '/api/v1' + path, {
    method,
    headers: {
      'content-type': 'application/json',
      ...headers,
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: response.status, body: await response.json() }
}

export async function makeAccount(prefix = 's5') {
  const username = `${prefix}_${randomUUID().slice(0, 12)}`
  const result = await request('/auth/register', { method: 'POST', body: { username, password } })
  assert.equal(result.status, 201)
  return result.body.accessToken
}

/** 需要二次登录（模拟换设备）时用：同时拿到用户名。 */
export async function makeAccountWithCredentials(prefix = 's5') {
  const username = `${prefix}_${randomUUID().slice(0, 12)}`
  const result = await request('/auth/register', { method: 'POST', body: { username, password } })
  assert.equal(result.status, 201)
  return { username, token: result.body.accessToken }
}

export async function login(username) {
  const result = await request('/auth/login', { method: 'POST', body: { username, password } })
  assert.equal(result.status, 200)
  return result.body.accessToken
}

export async function makeChild(token, nickname = '错题测试') {
  const result = await request('/children', {
    token,
    method: 'POST',
    body: { nickname, gradeLevel: 'GRADE_4' },
  })
  assert.equal(result.status, 201)
  return result.body.childId
}

/**
 * 造一份「已完成」的批改报告：直接写 grading 库，因为测试环境关掉了处理进程。
 * frames 缺省给「一错一对」两题，便于验证「只收录选中的题」。
 */
export async function seedGradingReport(childId, frames = [
  { result: 'WRONG', question: '12 × 8 = ▢', studentAnswer: '86', errorReason: '进位加错了' },
  { result: 'WRONG', question: '3/4 + 1/4 = ▢', studentAnswer: '1' },
]) {
  const imageId = `img_${randomUUID().replaceAll('-', '').slice(0, 20)}`
  const reportId = `rpt_${randomUUID().replaceAll('-', '').slice(0, 20)}`
  const imageKey = `images/${childId}/${imageId}.png`
  await db.gradingImage.create({
    data: {
      id: imageId,
      childId,
      storageKey: imageKey,
      contentType: 'image/png',
      byteSize: 2840,
    },
  })
  await db.gradingReport.create({
    data: { id: reportId, childId, imageId, subject: 'MATH', status: 'COMPLETED' },
  })
  const frameIds = []
  for (const [index, frame] of frames.entries()) {
    const id = `frm_${randomUUID().replaceAll('-', '').slice(0, 20)}`
    await db.questionFrame.create({
      data: {
        id,
        reportId,
        childId,
        frameIndex: index,
        bboxX: 6,
        bboxY: 8 + index * 24,
        bboxWidth: 88,
        bboxHeight: 14,
        question: frame.question,
        studentAnswer: frame.studentAnswer,
        result: frame.result,
        explanation: '解析内容',
        errorReason: frame.errorReason ?? null,
        confidence: 0.9,
        knowledgePointName: frame.knowledgePointName ?? null,
        ...(frame.explanationItems ? { explanationItems: frame.explanationItems } : {}),
        ...(frame.itemRelation ? { itemRelation: frame.itemRelation } : {}),
      },
    })
    frameIds.push(id)
  }
  return { reportId, frameIds, imageId }
}

/**
 * 把批改页图落入门禁栈的存储目录，让题图留存能读到真实文件。
 * AI 推断要有原图才跑，所以造「批改来源 + 可推断」的用例必须先把图放到位。
 */
export async function seedGradingPageFile(childId, report) {
  const storageDir = process.env.GRADING_STORAGE_DIR ?? ''
  assert.ok(storageDir.startsWith('.data-gate/'), 'GATE 栈的批改存储目录必须是相对 .data-gate/ 的路径')
  const imageDir = resolve(process.cwd(), '../grading', storageDir, 'images', childId)
  await mkdir(imageDir, { recursive: true })
  await writeFile(join(imageDir, `${report.imageId}.png`), readFileSync(join(fixtures, 'page.png')))
}

/** 上传一张真实 PNG 作为独立拍题来源。 */
export async function uploadMistakePhoto(token, childId, { file = 'page.png' } = {}) {
  const content = readFileSync(join(fixtures, file))
  const form = new FormData()
  form.append('image', new Blob([content], { type: 'image/png' }), file)
  const response = await fetch(gateway + `/api/v1/children/${childId}/mistake-photos`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}` },
    body: form,
  })
  return { status: response.status, body: await response.json() }
}

export function createCollection(token, childId, items, key = randomUUID()) {
  return request(`/children/${childId}/mistake-collections`, {
    token,
    method: 'POST',
    body: { items },
    headers: { 'idempotency-key': key },
  })
}

export function reportSource(reportId, frameId, expectedRevision = 1) {
  return { clientItemId: `c_${randomUUID().slice(0, 8)}`, source: { type: 'GRADING_REPORT', reportId, frameId, expectedRevision } }
}

/**
 * 收录一题并把分类结果直接写进库，绕开分类器。
 *
 * 测试不该依赖开发机上的 `MISTAKE_CLASSIFIER` 配置：测试造的是假题
 * （`12 × 8 = ▢` 这类），fake 靠关键词命中，真模型会诚实判「认不出」，
 * 两种结论都不该由测试去赌。写库的顺序保证确定性——一旦置成 CLASSIFIED，
 * worker 的领取条件（要求 PENDING）就再也不会覆盖它。
 */
export async function collectWithKnowledgePoint(token, childId, frames, label = '多位数的乘法') {
  const seed = await seedGradingReport(childId, frames)
  const created = await createCollection(token, childId, [reportSource(seed.reportId, seed.frameIds[0])])
  const finished = await waitForCollection(token, childId, created.body.collectionId)
  assert.equal(finished.items[0].status, 'COLLECTED', '收录未完成，后续断言无从谈起')
  const mistakeId = finished.items[0].mistakeId

  const node = await mistakeDb.knowledgePoint.findFirstOrThrow({ where: { label } })
  await mistakeDb.mistakeEntry.update({
    where: { id: mistakeId },
    data: {
      subject: node.subject,
      knowledgePointId: node.id,
      classificationStatus: 'CLASSIFIED',
      classificationReason: null,
      classificationModel: 'test-seed',
      classificationClaimedAt: null,
      classificationClaimOwner: null,
      classificationNextAt: null,
    },
  })
  // 正常链路里是分类成功后由 worker 踢索引，这里分类被我们跳过，得自己补一脚
  await kickIndex(childId)
  return { mistakeId, seed, node }
}

/** 触发索引重建（内部接口）：分类被测试跳过时手工补齐索引任务。 */
export async function kickIndex(childId) {
  const response = await fetch(`${mistakeUrl}/internal/mistakes/reindex`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-internal-token': process.env.INTERNAL_TOKEN ?? 'dev-internal-change-me',
    },
    body: JSON.stringify({ childId }),
  })
  // POST 建任务按约定回 201，这里只要求 2xx
  assert.ok(response.ok, `索引重建请求失败（${response.status}）`)
  return await response.json()
}

/** 等待收录操作跑完（worker 是异步的），超时即失败。 */
export async function waitForCollection(token, childId, collectionId, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const result = await request(`/children/${childId}/mistake-collections/${collectionId}`, { token })
    assert.equal(result.status, 200)
    if (result.body.status !== 'PROCESSING') return result.body
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  throw new Error(`collection ${collectionId} did not finish in ${timeoutMs}ms`)
}

/** 等分类 worker 至少尝试过一次（成功或失败都算），用于验证「分类失败也不丢题」。 */
/**
 * 等分类真的「落定」：被领取过且不再挂着领取痕迹。
 * 只等 attempts>=1 会在「刚抢到锁、还没写结果」的瞬间返回，断言终态会读到半截。
 *
 * 窗口给得宽：worker 每 5 秒取 3 条，真模型每条要几秒，套件里几十条积压时
 * 队尾要等一分多钟。这里等的是「异步链路最终会收敛」，不是吞吐指标。
 */
export async function waitForClassificationSettled(mistakeId, timeoutMs = 180_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const entry = await mistakeDb.mistakeEntry.findUnique({ where: { id: mistakeId } })
    assert.ok(entry, `mistake ${mistakeId} 不存在：分类失败也不应丢题`)
    if (entry.classificationAttempts >= 1 && entry.classificationClaimedAt === null) return entry
    await new Promise((resolve) => setTimeout(resolve, 300))
  }
  throw new Error(`mistake ${mistakeId} 分类未在 ${timeoutMs}ms 内落定`)
}

export async function waitForClassificationAttempt(mistakeId, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const entry = await mistakeDb.mistakeEntry.findUnique({ where: { id: mistakeId } })
    assert.ok(entry, `mistake ${mistakeId} 不存在：分类失败也不应丢题`)
    if (entry.classificationAttempts >= 1) return entry
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  throw new Error(`mistake ${mistakeId} 未被分类 worker 领取过，${timeoutMs}ms 超时`)
}

/**
 * 直接把一条错题写成「认不出」终态。
 *
 * 「分类器会认不出」由分类器与 worker 的单测负责（stub port，确定性）；集成层不该赌
 * 开发机上跑的是哪个分类器、更不该烧真模型额度。要先 waitForClassificationAttempt
 * 再写：worker 的完成更新按 classificationStatus='PENDING' 匹配，先领取过后再改终态，
 * 在途任务不会覆盖测试造的状态。
 */
export async function seedUnclassified(mistakeId) {
  await mistakeDb.mistakeEntry.update({
    where: { id: mistakeId },
    data: {
      knowledgePointId: null,
      classificationStatus: 'UNCLASSIFIED',
      classificationReason: 'MODEL_NULL',
      // 与 worker 的「分类器身份变化就把 MODEL_NULL 放回队列」对齐：
      // 写成别的身份会被下一轮轮询改回 PENDING，而这里要造的是稳定终态。
      classificationModel: process.env.MISTAKE_CLASSIFIER === 'llm' ? 'deepseek-flash' : 'fake',
      classificationClaimedAt: null,
      classificationClaimOwner: null,
      classificationNextAt: null,
    },
  })
}
