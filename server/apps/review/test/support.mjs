/**
 * 复习服务集成测试的共用辅助：真实网关链路 + 随机账号隔离数据。
 * 报告与题框直接由本文件造（批改处理进程在测试环境关掉），
 * 调度则走真实链路：收录 → MQ → 复习服务消费建调度。
 */
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { PrismaClient } from '../../grading/src/generated/client/index.js'
import { PrismaClient as ReviewPrismaClient } from '../src/generated/client/index.js'
import { PrismaClient as AccountPrismaClient } from '../../account/src/generated/client/index.js'
import { PrismaClient as MistakePrismaClient } from '../../mistake/src/generated/client/index.js'
import { RabbitEventBus, makeEnvelope } from '@server/bus'
import { loadEnv } from '@server/http'

loadEnv()

const here = dirname(fileURLToPath(import.meta.url))
export const fixtures = join(here, '../../mistake/test/fixtures')
export const gateway = process.env.GATEWAY_URL ?? 'http://localhost:3000'
export const reviewUrl = process.env.REVIEW_URL ?? 'http://localhost:3006'
export const internalToken = process.env.INTERNAL_TOKEN ?? 'dev-internal-change-me'
/** 批改库：用于造报告与题框（测试环境关掉了 S4 处理进程）。 */
export const gradingDb = new PrismaClient()
/** 复习库：用于验证后台状态（计划、迁移日志），不经接口。 */
export const reviewDb = new ReviewPrismaClient()
/** 账号库：仅用于配置「次日生效」的上限，验证计划读到的是当日生效值。 */
export const accountDb = new AccountPrismaClient()
/** 错题库：AC-053 联验要看这道题是否真的被移出。 */
export const mistakeDb = new MistakePrismaClient()
/** 事件总线：模拟错题侧事件（暂停/恢复/改判），验证消费端语义。 */
export const bus = new RabbitEventBus(process.env.RABBITMQ_URL ?? 'amqp://localhost:5672')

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

export async function makeAccount(prefix = 's6') {
  const username = `${prefix}_${randomUUID().slice(0, 12)}`
  const result = await request('/auth/register', { method: 'POST', body: { username, password } })
  assert.equal(result.status, 201)
  return result.body.accessToken
}

export async function makeChild(token, nickname = '复习测试') {
  const result = await request('/children', {
    token,
    method: 'POST',
    body: { nickname, gradeLevel: 'GRADE_4' },
  })
  assert.equal(result.status, 201)
  return result.body.childId
}

/** 造一份「已完成」的批改报告：直接写 grading 库，测试环境不需要真实批改。 */
export async function seedGradingReport(childId, frames = [{ result: 'WRONG', question: '12 × 8 = ▢', studentAnswer: '86' }]) {
  const imageId = `img_${randomUUID().replaceAll('-', '').slice(0, 20)}`
  const reportId = `rpt_${randomUUID().replaceAll('-', '').slice(0, 20)}`
  await gradingDb.gradingImage.create({
    data: {
      id: imageId,
      childId,
      storageKey: `images/${childId}/${imageId}.png`,
      contentType: 'image/png',
      byteSize: 2840,
    },
  })
  await gradingDb.gradingReport.create({
    data: { id: reportId, childId, imageId, subject: 'MATH', status: 'COMPLETED' },
  })
  const frameIds = []
  for (const [index, frame] of frames.entries()) {
    const id = `frm_${randomUUID().replaceAll('-', '').slice(0, 20)}`
    await gradingDb.questionFrame.create({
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
        confidence: 0.9,
      },
    })
    frameIds.push(id)
  }
  return { reportId, frameIds, imageId }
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
  return {
    clientItemId: `c_${randomUUID().slice(0, 8)}`,
    source: { type: 'GRADING_REPORT', reportId, frameId, expectedRevision },
  }
}

/** 走完整链路收录一道错题：造报告 → 经网关收录 → 等收录完成。 */
/**
 * 收录一道错题，并确保下游一定收到 `mistake.mistake-collected.v1`。
 *
 * 分类器是**进程级**配置（fake / llm），review 用例不该依赖开发机上的选择：
 * 真模型对测试造的假题会诚实判「认不出」，那就永远不发 collected 事件，
 * 调度自然建不起来。所以这里走真实网关收录，再自己补齐分类结果与事件——
 * 形状与 mistake 服务 `publishCollectOutcome` 一致，消费端按 mistakeId 幂等。
 */
export async function collectMistake(token, childId, question = '12 × 8 = ▢') {
  const report = await seedGradingReport(childId, [{ result: 'WRONG', question, studentAnswer: '86' }])
  const created = await createCollection(token, childId, [reportSource(report.reportId, report.frameIds[0])])
  // 收录端点按 D5「POST 建资源」返回 201；接受 202 是为了兼容后续异步化调整。
  assert.ok([201, 202].includes(created.status), `收录请求失败：${created.status}`)

  const deadline = Date.now() + 90_000
  let mistakeId = ''
  while (Date.now() < deadline) {
    const current = await request(`/children/${childId}/mistake-collections/${created.body.collectionId}`, { token })
    assert.equal(current.status, 200)
    if (current.body.status === 'COMPLETED') {
      const item = current.body.items[0]
      assert.equal(item.status, 'COLLECTED', `收录未成功：${JSON.stringify(item)}`)
      mistakeId = item.mistakeId
      break
    }
    await new Promise((resolve) => setTimeout(resolve, 300))
  }
  assert.ok(mistakeId, '收录超时')

  await seedCollectedEvent(childId, mistakeId, {
    type: 'GRADING_REPORT',
    reportId: report.reportId,
    frameId: report.frameIds[0],
    revision: 1,
  })
  return { mistakeId, reportId: report.reportId, frameId: report.frameIds[0] }
}

/**
 * 把作答内容钉成测试已知的题目与标准答案。
 *
 * 出题器与判定器都是**进程级**配置（REVIEW_GENERATOR / REVIEW_JUDGE），测试不该赌
 * 某个模型会输出什么：换 llm 跑，题干、答案、讲解全变，还会真的去调模型。
 * 要验判定路由与进度推进，就把题目和答案握在自己手里；生成流水线本身由
 * 「生成用例」只断言结构来覆盖。
 */
export async function pinCanonicalAttempt(attemptId, overrides = {}) {
  await reviewDb.reviewAttempt.update({
    where: { id: attemptId },
    data: {
      status: 'READY',
      question: '13 × 8 = ▢',
      standardAnswer: '104',
      judgeable: true,
      hint: '先想想乘法口诀，或者把算式拆成整十加几。',
      explanation: '第一步：把 13 拆成 10 + 3\n第二步：10 × 8 = 80，3 × 8 = 24\n第三步：80 + 24 = 104',
      genClaimedAt: null,
      ...overrides,
    },
  })
}

/** 读出这道作答在服务端记录的题干与标准答案（判断「答案有没有泄漏」只能用它）。 */
export async function attemptTruth(attemptId) {
  const row = await reviewDb.reviewAttempt.findUniqueOrThrow({ where: { id: attemptId } })
  return {
    question: row.question ?? '',
    standardAnswer: row.standardAnswer ?? '',
    hint: row.hint ?? '',
    explanation: row.explanation ?? '',
  }
}

export async function waitForSchedule(childId, mistakeId, timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const schedule = await reviewDb.reviewSchedule.findUnique({
      where: { childId_mistakeId: { childId, mistakeId } },
    })
    if (schedule) return schedule
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  throw new Error(`调度未建立：${mistakeId}`)
}

/** 给已收录的错题补分类结果并发布 collected 事件（等价于「分类成功」那一刻）。 */
async function seedCollectedEvent(childId, mistakeId, sourceRef, label = '多位数的乘法') {
  const node = await mistakeDb.knowledgePoint.findFirstOrThrow({ where: { label } })
  const entry = await mistakeDb.mistakeEntry.findUniqueOrThrow({ where: { id: mistakeId } })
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
  await publishDomainEvent('mistake.mistake-collected.v1', {
    mistakeId,
    childId,
    subject: node.subject,
    knowledgePoint: {
      knowledgePointId: node.id,
      subject: node.subject,
      category: node.category,
      topic: node.topic,
      label: node.label,
      path: node.path,
      gradeBands: node.gradeBands.split(','),
      version: node.version,
    },
    sourceRef,
    // S6 的 D+1 锚点：必须是孩子确认收录的原始时刻，不是分类完成时刻
    collectedAt: entry.collectedAt.toISOString(),
    version: entry.version,
  })
}

export async function publishDomainEvent(eventType, payload) {
  await bus.publish(
    makeEnvelope({
      eventType,
      actor: { type: 'SCHEDULER', id: 'review-test' },
      traceId: randomUUID(),
      childId: payload.childId,
      payload,
    }),
  )
}

export async function publishMistakeEvent(eventType, payload) {
  await bus.publish(
    makeEnvelope({
      eventType,
      actor: { type: 'SCHEDULER', id: 'review-test' },
      traceId: randomUUID(),
      childId: payload.childId,
      payload,
    }),
  )
}

/** 手工补跑每日计划（运维与测试共用同一入口）。 */
export async function runDailyPlan(date, childId) {
  const query = new URLSearchParams()
  if (date) query.set('date', date)
  // 排未来某天必须限定孩子，否则会连带改动真实用户的计划（曾经真的挪走了别人的复习题）
  if (childId) query.set('childId', childId)
  const suffix = query.toString() ? `?${query}` : ''
  const response = await fetch(`${reviewUrl}/internal/plan/run${suffix}`, {
    method: 'POST',
    headers: { 'x-internal-token': internalToken },
  })
  assert.equal(response.status, 200)
  return response.json()
}

/** 上传一张真实 PNG 作为纸面作答照片。 */
export function uploadReviewImage(token, childId, { file = 'page.png' } = {}) {
  const content = readFileSync(join(fixtures, file))
  const form = new FormData()
  form.append('image', new Blob([content], { type: 'image/png' }), file)
  return fetch(gateway + `/api/v1/children/${childId}/review-images`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}` },
    body: form,
  })
}

/** 上海日历日加减天数（测试里算期望日期，与实现口径一致）。 */
export function addDays(date, days) {
  const base = new Date(`${date}T00:00:00Z`)
  base.setUTCDate(base.getUTCDate() + days)
  return base.toISOString().slice(0, 10)
}

export function shanghaiDate(at = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at)
}

/** @db.Date 读出来是 UTC 零点，转成 YYYY-MM-DD 便于比较。 */
export function dateOf(value) {
  return value.toISOString().slice(0, 10)
}

/**
 * 直接造一条到期调度：排期类用例（AC-025/026）不关心收录链路，
 * 造 12 条比走 12 次真实收录快得多；收录链路由独立的 AC-007 用例覆盖。
 */
export async function seedSchedule(childId, { mistakeId = `mst_${randomUUID().slice(0, 20)}`, nextReviewDate, firstReviewDate, status = 'AWAITING', subject = 'MATH', knowledgePoint = { knowledgePointId: 'kp_test', subject: 'MATH', category: '数与代数', topic: '整数运算', label: '乘法', path: 'MATH/数与代数/整数运算/乘法' } } = {}) {
  const id = `sch_${randomUUID().replaceAll('-', '').slice(0, 20)}`
  const created = await reviewDb.reviewSchedule.create({
    data: {
      id,
      childId,
      mistakeId,
      subject,
      knowledgePoint,
      status,
      firstReviewDate: new Date(`${firstReviewDate}T00:00:00Z`),
      nextReviewDate: new Date(`${nextReviewDate}T00:00:00Z`),
    },
  })
  // 真实链路在建调度时会写一条 AWAITING 迁移；直接造库要对齐，否则轨迹断言会缺首条。
  await reviewDb.reviewScheduleTransition.create({
    data: { id: `tr_${randomUUID().replaceAll('-', '').slice(0, 20)}`, scheduleId: id, seq: 1, fromStatus: null, toStatus: 'AWAITING', reason: 'MISTAKE_COLLECTED' },
  })
  return created
}

/**
 * 改上限的「次日生效」字段：验证计划读的是当日生效值，而不是新配置。
 * 注意 account 的 check 约束把值限制在 10–100（S1 已验），测试不能用 1/3 这类小数。
 */
export async function setReviewLimit(childId, { reviewLimit, pendingReviewLimit = null, pendingEffectiveFrom = null }) {
  await accountDb.child.update({
    where: { id: childId },
    data: {
      reviewLimit,
      pendingReviewLimit,
      pendingEffectiveFrom: pendingEffectiveFrom ? new Date(`${pendingEffectiveFrom}T00:00:00Z`) : null,
    },
  })
}

/** 今日计划读侧：经网关取当天计划。 */
export function getToday(token, childId) {
  return request(`/children/${childId}/reviews/today`, { token })
}

export function createAttempt(token, childId, scheduleId, key = randomUUID()) {
  return request(`/children/${childId}/reviews/${scheduleId}/attempts`, {
    token,
    method: 'POST',
    headers: { 'idempotency-key': key },
  })
}

export function getAttempt(token, childId, attemptId) {
  return request(`/children/${childId}/review-attempts/${attemptId}`, { token })
}

export function hintAttempt(token, childId, attemptId) {
  return request(`/children/${childId}/review-attempts/${attemptId}/hint`, { token, method: 'POST' })
}

export function submitAttempt(token, childId, attemptId, body, key = randomUUID()) {
  return request(`/children/${childId}/review-attempts/${attemptId}/submission`, {
    token,
    method: 'POST',
    body,
    headers: { 'idempotency-key': key },
  })
}

/** 出题是异步的（worker 5s 轮询），轮询到目标状态为止。 */
export async function waitForAttempt(token, childId, attemptId, statuses, timeoutMs = 40_000) {
  const deadline = Date.now() + timeoutMs
  let last = null
  while (Date.now() < deadline) {
    const result = await getAttempt(token, childId, attemptId)
    assert.equal(result.status, 200)
    last = result.body
    if (statuses.includes(last.status)) return last
    await new Promise((resolve) => setTimeout(resolve, 300))
  }
  throw new Error(`作答未进入 ${statuses.join('/')}，当前 ${last?.status ?? 'null'}`)
}

/** 服务端更正判定（内部端点）：把某次作答的结论改成 result 并重算进度。 */
export async function correctAttempt(attemptId, result) {
  const response = await fetch(`${reviewUrl}/internal/review-attempts/${attemptId}/correction`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-internal-token': internalToken },
    body: JSON.stringify({ result }),
  })
  return { status: response.status, body: await response.json() }
}

/** 作废作答（内部端点）：题目本身有误或人工判定不可信。 */
export async function invalidateAttempt(attemptId, reason = 'GENERATION_INVALID') {
  const response = await fetch(`${reviewUrl}/internal/review-attempts/${attemptId}/invalidate`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-internal-token': internalToken },
    body: JSON.stringify({ reason }),
  })
  return { status: response.status, body: await response.json() }
}

/** 手工对账：只跑指定孩子，避免动到并行用例的数据。 */
export async function runReconcile(childId) {
  const response = await fetch(`${reviewUrl}/internal/plan/reconcile?childId=${encodeURIComponent(childId)}`, {
    method: 'POST',
    headers: { 'x-internal-token': internalToken },
  })
  assert.equal(response.status, 200)
  return response.json()
}

/** 举一反三（AC-019）：独立练习，不挂调度。 */
export function createPractice(token, childId, mistakeId, key = randomUUID()) {
  return request(`/children/${childId}/reviews/practices`, {
    token,
    method: 'POST',
    body: { mistakeId },
    headers: { 'idempotency-key': key },
  })
}

/** 轮询等待调度进入目标状态（事件经 MQ，处理有延迟）。 */
export async function waitForStatus(childId, mistakeId, status, timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs
  let last = null
  while (Date.now() < deadline) {
    last = await reviewDb.reviewSchedule.findUnique({ where: { childId_mistakeId: { childId, mistakeId } } })
    if (last?.status === status) return last
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  throw new Error(`调度未进入 ${status}，当前 ${last?.status ?? 'null'}`)
}
