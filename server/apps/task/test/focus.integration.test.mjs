/** S3 专注会话真实服务回归：状态机、占用互斥、幂等与时长口径。 */
import { test } from 'vitest'
import assert from 'node:assert/strict'
import { db, makeAccount, makeChild, makeTask, request } from './support.mjs'

function focusPath(childId, taskId) {
  return `/children/${childId}/tasks/${taskId}/focus-sessions`
}

/** 把会话起点挪到过去，让补报的 occurredAt 落在合法区间内，从而可断言确定的时长。 */
async function backdateSession(sessionId, seconds) {
  const startedAt = new Date(Date.now() - seconds * 1000)
  await db.focusSession.update({ where: { id: sessionId }, data: { startedAt } })
  return startedAt
}

function plusSeconds(base, seconds) {
  return new Date(base.getTime() + seconds * 1000).toISOString()
}

async function startFocus(token, childId, taskId, deviceId) {
  return request(focusPath(childId, taskId), { token, method: 'POST', body: { deviceId } })
}

test('AC-001/002/031/032：求助暂停单独计时，继续后恢复正计时，结束释放占用', async () => {
  const token = await makeAccount('s3')
  const childId = await makeChild(token)
  const taskId = await makeTask(token, childId)
  const path = focusPath(childId, taskId)

  const started = await startFocus(token, childId, taskId, 'device-a')
  assert.equal(started.status, 201)
  assert.equal(started.body.state, 'RUNNING')
  assert.equal(started.body.focusDurationSec, 0)
  assert.ok(started.body.leaseId, '开始专注必须返回占用凭据')
  const sessionId = started.body.sessionId

  // 会话起点挪到 600 秒前：专注 300s → 求助 100s → 专注 100s → 结束。
  const base = await backdateSession(sessionId, 600)
  const paused = await request(`${path}/${sessionId}/pause`, {
    token,
    method: 'PATCH',
    body: { reason: 'HELP', seq: 2, occurredAt: plusSeconds(base, 300) },
  })
  assert.equal(paused.status, 200)
  assert.equal(paused.body.state, 'PAUSED_FOR_HELP')

  const resumed = await request(`${path}/${sessionId}/resume`, {
    token,
    method: 'PATCH',
    body: { seq: 3, occurredAt: plusSeconds(base, 400) },
  })
  assert.equal(resumed.status, 200)
  assert.equal(resumed.body.state, 'RUNNING')

  const finished = await request(`${path}/${sessionId}/finish`, {
    token,
    method: 'PATCH',
    body: { seq: 4, occurredAt: plusSeconds(base, 500) },
  })
  assert.equal(finished.status, 200)
  assert.equal(finished.body.state, 'FINISHED')
  // 专注 = 300 + 100，求助 = 100（AC-002：求助用时单列）。
  assert.equal(finished.body.focusDurationSec, 400)
  assert.equal(finished.body.helpDurationSec, 100)

  const occupancy = await request(`/children/${childId}/tasks/${taskId}/occupancy`, { token })
  assert.equal(occupancy.body.occupancy, null, '结束专注后占用应释放')
})

test('AC-031：切后台暂停不计入专注，锁屏同理', async () => {
  const token = await makeAccount('s3')
  const childId = await makeChild(token)
  const taskId = await makeTask(token, childId)
  const path = focusPath(childId, taskId)
  const started = await startFocus(token, childId, taskId, 'device-a')
  const sessionId = started.body.sessionId
  const base = await backdateSession(sessionId, 610)

  await request(`${path}/${sessionId}/pause`, {
    token,
    method: 'PATCH',
    body: { reason: 'BACKGROUND', seq: 2, occurredAt: plusSeconds(base, 100) },
  })
  await request(`${path}/${sessionId}/resume`, {
    token,
    method: 'PATCH',
    body: { seq: 3, occurredAt: plusSeconds(base, 300) },
  })
  await request(`${path}/${sessionId}/pause`, {
    token,
    method: 'PATCH',
    body: { reason: 'LOCK', seq: 4, occurredAt: plusSeconds(base, 400) },
  })
  await request(`${path}/${sessionId}/resume`, {
    token,
    method: 'PATCH',
    body: { seq: 5, occurredAt: plusSeconds(base, 500) },
  })
  const finished = await request(`${path}/${sessionId}/finish`, {
    token,
    method: 'PATCH',
    body: { seq: 6, occurredAt: plusSeconds(base, 600) },
  })
  assert.equal(finished.body.focusDurationSec, 300)
  assert.equal(finished.body.helpDurationSec, 0)
})

test('AC-056 机制：另一台设备不能抢占正在专注的任务', async () => {
  const token = await makeAccount('s3')
  const childId = await makeChild(token)
  const taskId = await makeTask(token, childId)
  const first = await startFocus(token, childId, taskId, 'device-a')
  assert.equal(first.status, 201)

  const blocked = await startFocus(token, childId, taskId, 'device-b')
  assert.equal(blocked.status, 409)
  assert.equal(blocked.body.type, 'TASK_OCCUPIED')
  assert.equal(blocked.body.deviceId, 'device-a')
})

test('同设备重复开始幂等：返回同一会话与同一占用凭据', async () => {
  const token = await makeAccount('s3')
  const childId = await makeChild(token)
  const taskId = await makeTask(token, childId)
  const first = await startFocus(token, childId, taskId, 'device-a')
  const again = await startFocus(token, childId, taskId, 'device-a')
  assert.equal(again.status, 201)
  assert.equal(again.body.sessionId, first.body.sessionId)
  assert.equal(again.body.leaseId, first.body.leaseId)
  assert.equal(again.body.state, 'RUNNING')
})

test('迁移序号与状态机：同 seq 异动作冲突，结束后不能再暂停', async () => {
  const token = await makeAccount('s3')
  const childId = await makeChild(token)
  const taskId = await makeTask(token, childId)
  const path = focusPath(childId, taskId)
  const started = await startFocus(token, childId, taskId, 'device-a')
  const sessionId = started.body.sessionId
  await backdateSession(sessionId, 600)

  assert.equal(
    (await request(`${path}/${sessionId}/pause`, { token, method: 'PATCH', body: { reason: 'BACKGROUND', seq: 2 } })).status,
    200,
  )
  // 同 seq 换成 RESUMED：客户端状态错乱，回 409 而不是默默覆盖。
  const conflicted = await request(`${path}/${sessionId}/resume`, { token, method: 'PATCH', body: { seq: 2 } })
  assert.equal(conflicted.status, 409)
  assert.equal(conflicted.body.type, 'TASK_SESSION_SEQ_CONFLICT')

  assert.equal(
    (await request(`${path}/${sessionId}/finish`, { token, method: 'PATCH', body: { seq: 3 } })).status,
    200,
  )
  const afterFinish = await request(`${path}/${sessionId}/pause`, { token, method: 'PATCH', body: { reason: 'HELP', seq: 4 } })
  assert.equal(afterFinish.status, 409)
  assert.equal(afterFinish.body.type, 'TASK_SESSION_STATE_INVALID')
})

test('超出 INT4 的迁移序号回 400 而不是 500', async () => {
  const token = await makeAccount('s3')
  const childId = await makeChild(token)
  const taskId = await makeTask(token, childId)
  const path = focusPath(childId, taskId)
  const started = await startFocus(token, childId, taskId, 'device-a')
  await backdateSession(started.body.sessionId, 60)

  // 毫秒时间戳这类「过大序号」曾经直接打穿到库里的 integer 列变成 500，这里守住入参边界。
  const overflow = await request(`${path}/${started.body.sessionId}/pause`, {
    token,
    method: 'PATCH',
    body: { reason: 'BACKGROUND', seq: Date.now() },
  })
  assert.equal(overflow.status, 400)
  assert.equal(overflow.body.type, 'TASK_SEQ_INVALID')
})

test('心跳续期租约；他设备心跳被拒绝', async () => {
  const token = await makeAccount('s3')
  const childId = await makeChild(token)
  const taskId = await makeTask(token, childId)
  const started = await startFocus(token, childId, taskId, 'device-a')
  const heartbeat = `/children/${childId}/tasks/${taskId}/occupancy/heartbeat`

  const renewed = await request(heartbeat, { token, method: 'PUT', body: { deviceId: 'device-a' } })
  assert.equal(renewed.status, 200)
  assert.ok(new Date(renewed.body.expiresAt).getTime() > Date.now())

  const foreign = await request(heartbeat, { token, method: 'PUT', body: { deviceId: 'device-b' } })
  assert.equal(foreign.status, 409)
  assert.equal(foreign.body.type, 'TASK_OCCUPIED')

  await request(`/children/${childId}/tasks/${taskId}/focus-sessions/${started.body.sessionId}/finish`, {
    token,
    method: 'PATCH',
    body: { seq: 2 },
  })
  const missing = await request(heartbeat, { token, method: 'PUT', body: { deviceId: 'device-a' } })
  assert.equal(missing.status, 404)
  assert.equal(missing.body.type, 'TASK_OCCUPANCY_NOT_FOUND')
})

test('AC-001：完成作业时联动收口会话并释放占用', async () => {
  const token = await makeAccount('s3')
  const childId = await makeChild(token)
  const taskId = await makeTask(token, childId)
  const started = await startFocus(token, childId, taskId, 'device-a')
  const base = await backdateSession(started.body.sessionId, 300)
  await request(`/children/${childId}/tasks/${taskId}/focus-sessions/${started.body.sessionId}/pause`, {
    token,
    method: 'PATCH',
    body: { reason: 'HELP', seq: 2, occurredAt: plusSeconds(base, 120) },
  })

  const blocked = await request(`/children/${childId}/tasks/${taskId}/complete`, { token, method: 'PATCH', body: {} })
  assert.equal(blocked.status, 409)
  assert.equal(blocked.body.type, 'TASK_OCCUPIED')

  const completed = await request(`/children/${childId}/tasks/${taskId}/complete`, {
    token,
    method: 'PATCH',
    body: { leaseId: started.body.leaseId },
  })
  assert.equal(completed.status, 200)
  assert.equal(completed.body.status, 'DONE')

  const session = await db.focusSession.findUnique({ where: { id: started.body.sessionId } })
  assert.equal(session.state, 'FINISHED')
  // 收口时仍在求助暂停中：求助段持续到收口（S3 卡「整段口径」）。
  assert.equal(session.focusDurationSec, 120)
  assert.equal(session.helpDurationSec, 180)
  const occupancy = await request(`/children/${childId}/tasks/${taskId}/occupancy`, { token })
  assert.equal(occupancy.body.occupancy, null)
})

test('移除任务同样收口会话；占用期间他设备移除被拒绝', async () => {
  const token = await makeAccount('s3')
  const childId = await makeChild(token)
  const taskId = await makeTask(token, childId)
  const started = await startFocus(token, childId, taskId, 'device-a')
  const base = await backdateSession(started.body.sessionId, 200)
  await request(`/children/${childId}/tasks/${taskId}/focus-sessions/${started.body.sessionId}/pause`, {
    token,
    method: 'PATCH',
    body: { reason: 'HELP', seq: 2, occurredAt: plusSeconds(base, 60) },
  })

  const blocked = await request(`/children/${childId}/tasks/${taskId}`, { token, method: 'DELETE', body: {} })
  assert.equal(blocked.status, 409)
  assert.equal(blocked.body.type, 'TASK_OCCUPIED')

  const removed = await request(`/children/${childId}/tasks/${taskId}`, {
    token,
    method: 'DELETE',
    body: { leaseId: started.body.leaseId },
  })
  assert.equal(removed.status, 200)
  assert.equal(removed.body.status, 'REMOVED')

  const session = await db.focusSession.findUnique({ where: { id: started.body.sessionId } })
  assert.equal(session.state, 'FINISHED')
  assert.equal(session.focusDurationSec, 60)
  assert.equal(session.helpDurationSec, 140)
})

test('占用过期后新设备接管：旧会话先结算再开新会话', async () => {
  const token = await makeAccount('s3')
  const childId = await makeChild(token)
  const taskId = await makeTask(token, childId)
  const stale = await startFocus(token, childId, taskId, 'device-a')
  const base = await backdateSession(stale.body.sessionId, 120)
  await request(`/children/${childId}/tasks/${taskId}/focus-sessions/${stale.body.sessionId}/pause`, {
    token,
    method: 'PATCH',
    body: { reason: 'HELP', seq: 2, occurredAt: plusSeconds(base, 60) },
  })
  // 模拟异常断开：心跳停止后占用过期。
  await db.taskOccupancy.update({
    where: { taskId },
    data: { expiresAt: new Date(Date.now() - 1000), lastHeartbeatAt: new Date(Date.now() - 61_000) },
  })

  const takeover = await startFocus(token, childId, taskId, 'device-b')
  assert.equal(takeover.status, 201)
  assert.notEqual(takeover.body.sessionId, stale.body.sessionId)
  assert.equal(takeover.body.state, 'RUNNING')

  const settled = await db.focusSession.findUnique({ where: { id: stale.body.sessionId } })
  assert.equal(settled.state, 'FINISHED')
  assert.equal(settled.focusDurationSec, 60)
  assert.ok(settled.helpDurationSec >= 60, '旧会话的求助区间照常结算')
})

test('占用过期后移除任务：过期占用视同无占用，另一台设备无需解除直接删', async () => {
  const token = await makeAccount('s3')
  const childId = await makeChild(token)
  const taskId = await makeTask(token, childId)
  const started = await startFocus(token, childId, taskId, 'device-a')
  // 模拟原设备重装/断电：心跳停止后占用过期。
  await db.taskOccupancy.update({
    where: { taskId },
    data: { expiresAt: new Date(Date.now() - 1000), lastHeartbeatAt: new Date(Date.now() - 61_000) },
  })

  // 另一台设备（无凭据，如刚重装的 App）直接移除：不应再被旧占用拦截。
  const removed = await request(`/children/${childId}/tasks/${taskId}`, { token, method: 'DELETE', body: {} })
  assert.equal(removed.status, 200)
  assert.equal(removed.body.status, 'REMOVED')

  // 行内残留占用照常清理，旧会话联动收口。
  const occupancy = await db.taskOccupancy.findUnique({ where: { taskId } })
  assert.equal(occupancy, null)
  const settled = await db.focusSession.findUnique({ where: { id: started.body.sessionId } })
  assert.equal(settled.state, 'FINISHED')
})

test('occurredAt 越界被钳制，不能凭补报拉长专注时长', async () => {
  const token = await makeAccount('s3')
  const childId = await makeChild(token)
  const taskId = await makeTask(token, childId)
  const path = focusPath(childId, taskId)
  const started = await startFocus(token, childId, taskId, 'device-a')
  const sessionId = started.body.sessionId
  await backdateSession(sessionId, 60)

  await request(`${path}/${sessionId}/pause`, {
    token,
    method: 'PATCH',
    body: { reason: 'BACKGROUND', seq: 2, occurredAt: '2020-01-01T00:00:00.000Z' },
  })
  const finished = await request(`${path}/${sessionId}/finish`, {
    token,
    method: 'PATCH',
    body: { seq: 3, occurredAt: '2099-01-01T00:00:00.000Z' },
  })
  assert.equal(finished.status, 200)
  assert.ok(finished.body.focusDurationSec <= 61, `越界时刻应被钳制，实际 ${finished.body.focusDurationSec}`)
})

test('FOCUS-02/05/06：多轮独立结算，历史累计排除暂停并支持重试', async () => {
  const token = await makeAccount('rounds')
  const childId = await makeChild(token)
  const taskId = await makeTask(token, childId)
  const path = focusPath(childId, taskId)
  const first = await request(path, { token, method: 'POST', body: { deviceId: 'round-device', plannedMinutes: 5 } })
  assert.equal(first.status, 201)
  assert.equal(first.body.plannedMinutes, 5)
  const base = await backdateSession(first.body.sessionId, 500)
  await request(`${path}/${first.body.sessionId}/pause`, { token, method: 'PATCH', body: { reason: 'HELP', seq: 2, occurredAt: plusSeconds(base, 100) } })
  await request(`${path}/${first.body.sessionId}/resume`, { token, method: 'PATCH', body: { seq: 3, occurredAt: plusSeconds(base, 200) } })
  const finishBody = { seq: 4, occurredAt: plusSeconds(base, 300) }
  const finished = await request(`${path}/${first.body.sessionId}/finish`, { token, method: 'PATCH', body: finishBody })
  assert.equal(finished.body.focusDurationSec, 200)
  const retried = await request(`${path}/${first.body.sessionId}/finish`, { token, method: 'PATCH', body: finishBody })
  assert.equal(retried.body.focusDurationSec, 200)
  const second = await request(path, { token, method: 'POST', body: { deviceId: 'round-device', plannedMinutes: 10 } })
  assert.notEqual(second.body.sessionId, first.body.sessionId)
  assert.equal(second.body.plannedMinutes, 10)
  const secondBase = await backdateSession(second.body.sessionId, 100)
  await request(`${path}/${second.body.sessionId}/finish`, { token, method: 'PATCH', body: { seq: 2, occurredAt: plusSeconds(secondBase, 60) } })
  const history = await request(path, { token })
  assert.equal(history.status, 200)
  assert.equal(history.body.sessionCount, 2)
  assert.equal(history.body.focusDurationSec, 260)
  assert.equal(history.body.items.length, 2)
  const pageOne = await request(`${path}?limit=1`, { token })
  assert.equal(pageOne.body.items.length, 1)
  assert.equal(pageOne.body.focusDurationSec, 260)
  assert.ok(pageOne.body.nextCursor)
  assert.notEqual(pageOne.body.nextCursor, pageOne.body.items[0].sessionId)
  const invalidCursor = await request(`${path}?cursor=invalid`, { token })
  assert.equal(invalidCursor.status, 400)
  const pageTwo = await request(`${path}?limit=1&cursor=${pageOne.body.nextCursor}`, { token })
  assert.equal(pageTwo.body.items.length, 1)
  assert.notEqual(pageOne.body.items[0].sessionId, pageTwo.body.items[0].sessionId)
  assert.equal(pageTwo.body.focusDurationSec, 260)
  assert.equal(pageTwo.body.nextCursor, null)
  await db.focusSession.update({ where: { id: first.body.sessionId }, data: { startedAt: new Date('2026-10-25T15:59:59.000Z') } })
  await db.focusSession.update({ where: { id: second.body.sessionId }, data: { startedAt: new Date('2026-10-25T16:00:00.000Z') } })
  const beforeMidnight = await request(`${path}?date=2026-10-25`, { token })
  const afterMidnight = await request(`${path}?date=2026-10-26`, { token })
  assert.equal(beforeMidnight.body.focusDurationSec, 200)
  assert.equal(afterMidnight.body.focusDurationSec, 60)
  assert.equal(beforeMidnight.body.sessionCount, 1)
  assert.equal(afterMidnight.body.sessionCount, 1)
  const otherChild = await makeChild(token)
  const forbidden = await request(focusPath(otherChild, taskId), { token })
  assert.equal(forbidden.status, 403)
  const invalidDate = await request(`${path}?date=2026-02-30`, { token })
  assert.equal(invalidDate.status, 400)
})

test('FOCUS-09：周报以上海周边界和开始时刻归属多轮时长', async () => {
  const token = await makeAccount('weekfocus')
  const childId = await makeChild(token)
  const taskId = await makeTask(token, childId)
  const path = focusPath(childId, taskId)
  for (const [startedAt, seconds] of [
    ['2026-10-25T15:59:59.000Z', 11],
    ['2026-10-25T16:00:00.000Z', 22],
    ['2026-11-01T15:59:59.000Z', 33],
    ['2026-11-01T16:00:00.000Z', 44],
  ]) {
    const started = await startFocus(token, childId, taskId, 'week-device')
    await request(`${path}/${started.body.sessionId}/finish`, { token, method: 'PATCH', body: { seq: 2 } })
    await db.focusSession.update({ where: { id: started.body.sessionId }, data: { startedAt: new Date(startedAt), focusDurationSec: seconds } })
  }
  const summary = await request(`/internal/children/${childId}/task-weekly-summary?weekStart=2026-10-26`, {
    base: process.env.TASK_URL ?? 'http://localhost:3002',
    headers: { 'x-internal-token': process.env.INTERNAL_TOKEN ?? 'dev-internal-change-me' },
  })
  assert.equal(summary.status, 200)
  assert.equal(summary.body.focusSeconds, 55)
})

test('调整预计用时：未开始可改、专注中锁定、结束后恢复、移除后拒绝', async () => {
  const token = await makeAccount('s3')
  const childId = await makeChild(token)
  const taskId = await makeTask(token, childId, { title: '调整时长', subject: 'MATH', estimatedMinutes: 10 })
  const path = `/children/${childId}/tasks/${taskId}`

  // 未开始：正常调整并返回新值
  const updated = await request(path, { token, method: 'PATCH', body: { estimatedMinutes: 25 } })
  assert.equal(updated.status, 200)
  assert.equal(updated.body.estimatedMinutes, 25)

  // 与创建同口径：10–30 的整数
  for (const invalid of [9, 31, 12.5, '20']) {
    const rejected = await request(path, { token, method: 'PATCH', body: { estimatedMinutes: invalid } })
    assert.equal(rejected.status, 400, `estimatedMinutes=${invalid} 应拒绝`)
  }

  // 专注已开始（任一设备持有活占用）：锁定时长
  const started = await startFocus(token, childId, taskId, 'device-a')
  assert.equal(started.status, 201)
  const locked = await request(path, { token, method: 'PATCH', body: { estimatedMinutes: 20 } })
  assert.equal(locked.status, 409)
  assert.equal(locked.body.type, 'TASK_FOCUS_ACTIVE')

  // 会话结束后恢复可调
  const finished = await request(`${focusPath(childId, taskId)}/${started.body.sessionId}/finish`, {
    token, method: 'PATCH', body: { seq: 2 },
  })
  assert.equal(finished.status, 200)
  const afterFinish = await request(path, { token, method: 'PATCH', body: { estimatedMinutes: 15 } })
  assert.equal(afterFinish.status, 200)
  assert.equal(afterFinish.body.estimatedMinutes, 15)

  // 已移除不可改
  await request(path, { token, method: 'DELETE', body: {} })
  const removed = await request(path, { token, method: 'PATCH', body: { estimatedMinutes: 20 } })
  assert.equal(removed.status, 409)
  assert.equal(removed.body.type, 'TASK_ALREADY_REMOVED')
})
