/**
 * 学情服务集成测试的共用辅助：真实网关链路 + 随机账号隔离数据 + 真实 MQ。
 *
 * 上游事件由本文件直接发布（review/mistake 的事件形状已定稿）：学情是纯事件驱动的投影，
 * 这样既走真实 RabbitMQ 与真实消费进程，又不依赖分类器/出题器这些进程级模型开关。
 */
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { PrismaClient as InsightPrismaClient } from '../src/generated/client/index.js'
import { PrismaClient as TaskPrismaClient } from '../../task/src/generated/client/index.js'
import { PrismaClient as ReviewPrismaClient } from '../../review/src/generated/client/index.js'
import { PrismaClient as MistakePrismaClient } from '../../mistake/src/generated/client/index.js'
import { RabbitEventBus, makeEnvelope } from '@server/bus'
import { loadEnv } from '@server/http'

loadEnv()

export const gateway = process.env.GATEWAY_URL ?? 'http://localhost:3000'
export const internalToken = process.env.INTERNAL_TOKEN ?? 'dev-internal-change-me'
/** 学情库：验证投影落库事实（分档、样本 state），不经接口。 */
export const insightDb = new InsightPrismaClient()
/** 任务库：周报要按时间窗统计任务，测试直接造「上周计划、本周完成」这类无法用 API 造的数据。 */
export const taskDb = new TaskPrismaClient()
/**
 * 上游库句柄：对账要验「事件丢了但上游有真相」。
 * 事件丢了是什么样？就是本服务没有样本、上游却有那一行——所以真相直接写上游库，
 * 与「事件在 MQ 里丢了」在数据上等价。
 */
export const reviewDb = new ReviewPrismaClient()
export const mistakeDb = new MistakePrismaClient()
/** 事件总线：模拟上游发布，验证消费端语义。 */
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

export async function makeAccount(prefix = 's7') {
  const username = `${prefix}_${randomUUID().slice(0, 12)}`
  const result = await request('/auth/register', { method: 'POST', body: { username, password } })
  assert.equal(result.status, 201)
  return result.body.accessToken
}

export async function makeChild(token, nickname = '学情测试') {
  const result = await request('/children', {
    token,
    method: 'POST',
    body: { nickname, gradeLevel: 'GRADE_6' },
  })
  assert.equal(result.status, 201)
  return result.body.childId
}

/** 造一个知识点值拷贝：形状与 S5 的 KnowledgePointView 一致（学情只做值拷贝，不演化词表）。 */
export function makeKnowledgePoint(label = '多位数的乘法', overrides = {}) {
  const slug = label
  return {
    knowledgePointId: `kp_${randomUUID().replaceAll('-', '').slice(0, 20)}`,
    subject: 'MATH',
    category: '数与代数',
    topic: '乘法',
    label: slug,
    path: `MATH/数与代数/乘法/${slug}`,
    gradeBands: ['G5', 'G6'],
    version: 1,
    ...overrides,
  }
}

export async function publishDomainEvent(eventType, payload) {
  await bus.publish(
    makeEnvelope({
      eventType,
      actor: { type: 'SCHEDULER', id: 'insight-test' },
      traceId: randomUUID(),
      childId: payload.childId,
      payload,
    }),
  )
}

/** 发「新建调度」：学情据此建知识点投影（数据不足、0 样本）。 */
export async function publishScheduleCreated({ childId, knowledgePoint, scheduleId, mistakeId }) {
  await publishDomainEvent('review.review-schedule-created.v1', {
    scheduleId: scheduleId ?? `sch_${randomUUID().replaceAll('-', '').slice(0, 20)}`,
    childId,
    mistakeId: mistakeId ?? `mst_${randomUUID().replaceAll('-', '').slice(0, 20)}`,
    firstReviewDate: '2026-11-02',
    knowledgePoint,
    version: 1,
  })
}

/** 发「有效作答完成」：默认造一次答对，id 即 attemptId。 */
export async function publishAttemptCompleted({
  childId,
  knowledgePoint,
  attemptId,
  scheduleId,
  mistakeId,
  correct = true,
  hintUsed = false,
  attemptedAt = new Date().toISOString(),
}) {
  await publishDomainEvent('review.review-attempt-completed.v1', {
    attemptId: attemptId ?? `att_${randomUUID().replaceAll('-', '').slice(0, 20)}`,
    scheduleId: scheduleId ?? `sch_${randomUUID().replaceAll('-', '').slice(0, 20)}`,
    childId,
    mistakeId: mistakeId ?? `mst_${randomUUID().replaceAll('-', '').slice(0, 20)}`,
    result: correct ? 'CORRECT' : 'WRONG',
    hintUsed,
    knowledgePoint,
    attemptedAt,
  })
}

/** 轮询等投影收敛：事件是异步的，等到断言成立或超时（等的是收敛，不是吞吐）。 */
export async function waitForMastery(childId, knowledgePointId, predicate, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs
  let last = null
  while (Date.now() < deadline) {
    last = await insightDb.knowledgePointMastery.findUnique({
      where: { childId_knowledgePointId: { childId, knowledgePointId } },
    })
    if (last && predicate(last)) return last
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  throw new Error(`等不到投影满足条件：${JSON.stringify(last)}`)
}

/** 轮询等某个样本收敛到指定 state。 */
export async function waitForSampleState(attemptId, state, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs
  let last = null
  while (Date.now() < deadline) {
    last = await insightDb.masterySample.findUnique({ where: { id: attemptId } })
    if (last?.state === state) return last
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  throw new Error(`等不到样本进入 ${state}：${JSON.stringify(last)}`)
}

/** 经由网关读学情（与 App 走同一条链路）。 */
/**
 * 等待某个条件成立（异步收敛用）。
 * 断言前先等「事件都处理完了」，而不是「我现在看到的数字刚好满足期望」——
 * 后者在中间态上会偶然通过，跑得快时又会失败。
 */
export async function waitFor(predicate, { timeoutMs = 60_000, intervalMs = 100, label = '条件' } = {}) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await predicate()) return
    await new Promise((resolve) => setTimeout(resolve, intervalMs))
  }
  throw new Error(`等待${label}超时（${timeoutMs}ms）`)
}

export async function getInsights(token, childId, subject) {
  const query = subject ? `?subject=${encodeURIComponent(subject)}` : ''
  return request(`/children/${childId}/insights/knowledge-points${query}`, { token })
}

/**
 * 造一个任务（周报统计用）。
 * 为什么直接写库：任务完成时间、延期状态都由服务在「当下」决定，
 * 而周报口径要验的是「上周计划、本周完成」这种跨周组合，只能把时间摆好。
 */
export async function seedTask({
  childId,
  planDate = null,
  status = 'PENDING',
  type = 'REGULAR',
  completedAt = null,
  updatedAt = null,
  title = '测试任务',
}) {
  const id = `tsk_${randomUUID().replaceAll('-', '').slice(0, 20)}`
  await taskDb.task.create({
    data: {
      id,
      childId,
      title,
      subject: 'MATH',
      type,
      status,
      ...(planDate ? { planDate: new Date(`${planDate}T00:00:00Z`) } : {}),
      ...(completedAt ? { completedAt: new Date(completedAt) } : {}),
      ...(updatedAt ? { updatedAt: new Date(updatedAt) } : {}),
    },
  })
  return id
}

/** 造一次专注会话：focusDurationSec 与 helpDurationSec 分开记，周报只算前者。 */
export async function seedFocusSession({ taskId, childId, startedAt, focusDurationSec, helpDurationSec }) {
  await taskDb.focusSession.create({
    data: {
      id: `fss_${randomUUID().replaceAll('-', '').slice(0, 20)}`,
      taskId,
      childId,
      deviceId: 'dev_test',
      state: 'FINISHED',
      startedAt: new Date(startedAt),
      finishedAt: new Date(startedAt),
      focusDurationSec,
      helpDurationSec,
    },
  })
}

/** 造长期任务打卡（长期任务没有 planDate，只在四类之外单列次数）。 */
export async function seedDailyCheckIn({ taskId, childId, date }) {
  await taskDb.dailyCheckIn.create({
    data: {
      id: `chk_${randomUUID().replaceAll('-', '').slice(0, 20)}`,
      taskId,
      childId,
      date: new Date(`${date}T00:00:00Z`),
    },
  })
}

/** 内部补生成：指定周的周报（与运维补生成同一入口）。 */
export async function regenerateWeek(weekStart, childId) {
  const query = childId ? `?childId=${childId}` : ''
  const response = await fetch(
    `${process.env.INSIGHT_URL ?? 'http://localhost:3007'}/internal/weekly-reports/${weekStart}/regenerate${query}`,
    { method: 'POST', headers: { 'x-internal-token': internalToken } },
  )
  return { status: response.status, body: await response.json() }
}

/** 读最近一份周报 / 历史列表（与 App 同一条网关链路）。 */
export async function getLatestReport(token, childId) {
  return request(`/children/${childId}/weekly-reports/latest`, { token })
}

export async function listReports(token, childId, query = '') {
  return request(`/children/${childId}/weekly-reports${query}`, { token })
}

/** 上周与本周的周一（按当前真实日期算，避免写死日期在别的周失效）。 */
export function lastWeekStart(now = new Date()) {
  const shanghai = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
  const today = new Date(`${shanghai}T00:00:00Z`)
  const weekday = today.getUTCDay()
  const toMonday = weekday === 0 ? 6 : weekday - 1
  const thisMonday = new Date(today.getTime() - toMonday * 24 * 60 * 60 * 1000)
  const lastMonday = new Date(thisMonday.getTime() - 7 * 24 * 60 * 60 * 1000)
  return { thisWeek: thisMonday.toISOString().slice(0, 10), lastWeek: lastMonday.toISOString().slice(0, 10) }
}

/** 在上游库造一条「已判定作答」真相（学情侧没收到它的 completed 事件）。 */
export async function seedAttemptTruth({
  childId,
  attemptId,
  scheduleId = null,
  mistakeId,
  knowledgePoint,
  result = 'CORRECT',
  hintUsed = false,
  judgedAt = new Date().toISOString(),
  invalidated = false,
}) {
  await reviewDb.reviewAttempt.create({
    data: {
      id: attemptId,
      childId,
      scheduleId,
      mistakeId,
      status: invalidated ? 'INVALIDATED' : 'JUDGED',
      result,
      hintUsed,
      mainKnowledgePoint: knowledgePoint ?? null,
      judgedAt: new Date(judgedAt),
      submittedAt: new Date(judgedAt),
      ...(invalidated ? { invalidatedReason: 'CORRECTED' } : {}),
    },
  })
}

/**
 * 取一个真实存在的骨架知识点，拼成 KnowledgePointView 形状。
 * 为什么要真的：错题记录的 knowledgePointId 是外键，抄 id 时不能编；
 * 而且「学情按知识点聚合」要靠两边的 id 一致才对得上。
 */
export async function pickSkeletonKnowledgePoint(label) {
  const row = label
    ? await mistakeDb.knowledgePoint.findFirst({ where: { label } })
    : await mistakeDb.knowledgePoint.findFirst({ orderBy: { path: 'asc' } })
  if (!row) throw new Error('骨架知识点为空：先跑 pnpm seed')
  return {
    knowledgePointId: row.id,
    subject: row.subject,
    category: row.category,
    topic: row.topic,
    label: row.label,
  }
}

/**
 * 在上游库造一条错题真相（mistake 内部清单会返回它）。
 * 知识点用库里现成的骨架节点：外键必须真实存在。
 */
export async function seedMistakeTruth({ childId, mistakeId, knowledgePointId = null, eligibility = 'ACTIVE' }) {
  const resolvedKnowledgePointId =
    knowledgePointId ?? (await mistakeDb.knowledgePoint.findFirst({ select: { id: true } }))?.id ?? null

  await mistakeDb.mistakeEntry.create({
    data: {
      id: mistakeId,
      childId,
      subject: 'MATH',
      question: '对账用题干',
      fingerprint: mistakeId,
      status: 'ACTIVE',
      knowledgePointId: resolvedKnowledgePointId,
      classificationStatus: 'CLASSIFIED',
      collectedAt: new Date(),
    },
  })
  await mistakeDb.mistakeSource.create({
    data: {
      id: `src_${mistakeId}`,
      childId,
      mistakeId,
      sourceType: 'DIRECT_PHOTO',
      photoId: mistakeId,
      eligibility,
    },
  })
  return resolvedKnowledgePointId
}

/** 触发对账（与运维手工补跑同一入口）。 */
export async function runInsightReconcile({ childId, since } = {}) {
  const query = new URLSearchParams()
  if (childId) query.set('childId', childId)
  if (since) query.set('since', since)
  const response = await fetch(
    `${process.env.INSIGHT_URL ?? 'http://localhost:3007'}/internal/insights/reconcile?${query.toString()}`,
    { method: 'POST', headers: { 'x-internal-token': internalToken } },
  )
  return { status: response.status, body: await response.json() }
}

/** 删掉本服务的样本与投影：等价于「这些事件从来没到过」。 */
export async function forgetProjection(childId, attemptIds = []) {
  if (attemptIds.length > 0) {
    await insightDb.masterySample.deleteMany({ where: { childId, id: { in: attemptIds } } })
  }
  await insightDb.knowledgePointMastery.deleteMany({ where: { childId } })
  await insightDb.mistakeRecord.deleteMany({ where: { childId } })
}
