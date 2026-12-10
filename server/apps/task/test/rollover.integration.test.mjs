/**
 * 跨日 00:05 收口的真实库回归：直接调用任务处理器，真实 cron 由部署环境冒烟覆盖。
 * 数据用随机账号隔离；时间通过 run(now) 参数控制，不动系统时钟。
 */
import { test } from 'vitest'
import assert from 'node:assert/strict'
import { db, makeAccount, makeChild, makeTask } from './support.mjs'
import { TaskRollover } from '../src/tasks/task-rollover.service'

function makeRollover() {
  const published = []
  const bus = {
    publish: async (envelope) => {
      published.push(envelope)
    },
  }
  return { rollover: new TaskRollover(db, bus), published }
}

async function makeFocusSession({ childId, taskId, deviceId, startedAt, transitions }) {
  const session = await db.focusSession.create({
    data: {
      id: `test-${Math.random().toString(36).slice(2, 12)}`,
      taskId,
      childId,
      deviceId,
      state: 'RUNNING',
      startedAt,
    },
  })
  for (const transition of transitions) {
    await db.focusSessionTransition.create({
      data: {
        id: `test-${Math.random().toString(36).slice(2, 12)}`,
        sessionId: session.id,
        seq: transition.seq,
        action: transition.action,
        reason: transition.reason ?? null,
        occurredAt: transition.occurredAt,
      },
    })
  }
  return session
}

const HOUR = 60 * 60 * 1000

test('AC-013/046：普通任务跨日迁移为 OVERDUE_PENDING，重跑不重复迁移', async () => {
  const token = await makeAccount('s3')
  const childId = await makeChild(token)
  const taskId = await makeTask(token, childId)
  const yesterday = new Date(Date.now() - 26 * HOUR)
  await db.task.update({ where: { id: taskId }, data: { planDate: yesterday } })

  const { rollover } = makeRollover()
  const first = await rollover.run()
  assert.ok(first.markedOverdue >= 1)
  const migrated = await db.task.findUnique({ where: { id: taskId } })
  assert.equal(migrated.status, 'OVERDUE_PENDING')
  assert.equal(migrated.planDate.toISOString().slice(0, 10), yesterday.toISOString().slice(0, 10), '原计划日期保留')

  const afterFirst = await db.task.findUnique({ where: { id: taskId } })
  await rollover.run()
  // 断言这条记录没被再次迁移；全局计数会被并行测试的数据影响，不作断言。
  const afterSecond = await db.task.findUnique({ where: { id: taskId } })
  assert.equal(afterSecond.status, 'OVERDUE_PENDING')
  assert.equal(afterSecond.updatedAt.getTime(), afterFirst.updatedAt.getTime(), '重跑不产生新迁移')
})

test('AC-048：长期任务不参与延期迁移，只按每日记录表达完成', async () => {
  const token = await makeAccount('s3')
  const childId = await makeChild(token)
  const dailyId = await makeTask(token, childId, { title: '每日阅读', subject: 'ENGLISH', type: 'DAILY' })
  await makeRollover()
  const daily = await db.task.findUnique({ where: { id: dailyId } })
  assert.equal(daily.status, 'PENDING')
})

test('跨日陈旧会话按最后一次迁移收口并发布事件，重跑不重复收口', async () => {
  const token = await makeAccount('s3')
  const childId = await makeChild(token)
  const taskId = await makeTask(token, childId)
  const yesterday = new Date(Date.now() - 26 * HOUR)
  const session = await makeFocusSession({
    childId,
    taskId,
    deviceId: 'device-a',
    startedAt: yesterday,
    transitions: [
      { seq: 1, action: 'STARTED', occurredAt: yesterday },
      { seq: 2, action: 'PAUSED', reason: 'HELP', occurredAt: new Date(yesterday.getTime() + 300_000) },
      { seq: 3, action: 'RESUMED', occurredAt: new Date(yesterday.getTime() + 900_000) },
    ],
  })
  // 心跳停止 → 占用过期，符合收口条件。
  await db.taskOccupancy.create({
    data: {
      taskId,
      deviceId: 'device-a',
      leaseId: 'lease-rollover',
      acquiredAt: yesterday,
      lastHeartbeatAt: new Date(yesterday.getTime() + 900_000),
      expiresAt: new Date(Date.now() - HOUR),
    },
  })

  const { rollover, published } = makeRollover()
  const first = await rollover.run()
  assert.ok(first.settledSessionIds.includes(session.id))

  const settled = await db.focusSession.findUnique({ where: { id: session.id } })
  assert.equal(settled.state, 'FINISHED')
  assert.equal(settled.focusDurationSec, 300)
  assert.equal(settled.helpDurationSec, 600)

  const finishedEvent = published.find((envelope) => envelope.payload.sessionId === session.id)
  assert.ok(finishedEvent, '收口必须发布 focus-session-finished')
  assert.equal(finishedEvent.eventType, 'task.focus-session-finished.v1')
  assert.equal(finishedEvent.actor.type, 'SCHEDULER')
  assert.equal(finishedEvent.payload.focusDurationSec, 300)
  assert.equal(finishedEvent.payload.helpDurationSec, 600)

  const second = await rollover.run()
  assert.equal(second.settledSessionIds.length, 0, '重跑不重复收口')
})

test('心跳仍活跃的跨日会话不收口：跨零点继续学习是真实专注', async () => {
  const token = await makeAccount('s3')
  const childId = await makeChild(token)
  const taskId = await makeTask(token, childId)
  const yesterday = new Date(Date.now() - 26 * HOUR)
  const session = await makeFocusSession({
    childId,
    taskId,
    deviceId: 'device-live',
    startedAt: yesterday,
    transitions: [{ seq: 1, action: 'STARTED', occurredAt: yesterday }],
  })
  await db.taskOccupancy.create({
    data: {
      taskId,
      deviceId: 'device-live',
      leaseId: 'lease-live',
      acquiredAt: new Date(),
      lastHeartbeatAt: new Date(),
      expiresAt: new Date(Date.now() + HOUR),
    },
  })

  const { rollover } = makeRollover()
  const result = await rollover.run()
  assert.ok(!result.settledSessionIds.includes(session.id))
  const still = await db.focusSession.findUnique({ where: { id: session.id } })
  assert.equal(still.state, 'RUNNING')
})

test('上海零点前后与跨年边界：按上海日历日判断，不按 UTC', async () => {
  const token = await makeAccount('s3')
  const childId = await makeChild(token)
  const planDate = '2026-10-29'
  const dueToday = await makeTask(token, childId, { title: '计划日当天', subject: 'MATH' })
  const dueYesterday = await makeTask(token, childId, { title: '计划日在昨天', subject: 'MATH' })
  const yearEnd = await makeTask(token, childId, { title: '年末任务', subject: 'MATH' })
  await db.task.update({ where: { id: dueToday }, data: { planDate: new Date(`${planDate}T00:00:00Z`) } })
  await db.task.update({ where: { id: dueYesterday }, data: { planDate: new Date('2026-10-28T00:00:00Z') } })
  await db.task.update({ where: { id: yearEnd }, data: { planDate: new Date('2026-12-31T00:00:00Z') } })

  const { rollover } = makeRollover()
  // 上海 2026-10-29 23:59：计划日 10-29 仍属“今天”，不迁移。
  await rollover.run(new Date('2026-10-29T15:59:00.000Z'))
  assert.equal((await db.task.findUnique({ where: { id: dueToday } })).status, 'PENDING')

  // 上海 2026-10-30 00:05：10-29 变成昨天，迁移；10-28 的任务上一轮已迁移。
  await rollover.run(new Date('2026-10-29T16:05:00.000Z'))
  assert.equal((await db.task.findUnique({ where: { id: dueToday } })).status, 'OVERDUE_PENDING')
  assert.equal((await db.task.findUnique({ where: { id: dueYesterday } })).status, 'OVERDUE_PENDING')

  // 上海 2027-01-01 00:05（UTC 仍是 2026-12-31）：按上海时区跨年，年末任务迁移。
  await rollover.run(new Date('2026-12-31T16:05:00.000Z'))
  assert.equal((await db.task.findUnique({ where: { id: yearEnd } })).status, 'OVERDUE_PENDING')
})
