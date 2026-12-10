/** S33 每日任务实际起止时间、进行中状态与人工修正（真实网关）。 */
import { test } from 'vitest'
import assert from 'node:assert/strict'
import { db, makeAccount, makeChild, makeTask, request } from './support.mjs'

const DAY_MS = 86400000

function today() {
  return new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10)
}

/** 上海日历日（offset 0 = 今天，-1 = 昨天）。 */
function shanghaiDate(offset = 0) {
  return new Date(Date.now() + 8 * 3600000 + offset * DAY_MS).toISOString().slice(0, 10)
}

/**
 * 指定上海日历日的某个钟点。
 * 修正用例一律用「昨天 10:00」这类固定钟点：跑测试的时刻可能刚过上海零点，
 * 用「几分钟前」会把时间落到前一天，日界校验就会把合法值当跨日拒掉。
 */
function atShanghai(date, clock) {
  return new Date(`${date}T${clock}:00+08:00`)
}

async function reportOf(token, childId, date) {
  const response = await request(`/children/${childId}/tasks/daily-report?date=${date}`, { token })
  assert.equal(response.status, 200)
  return response.body
}

function itemOf(report, taskId) {
  return report.items.find((item) => item.taskId === taskId)
}

test('S33 会话开始时进行中且带开始时刻，收口后结束时刻来自会话', async () => {
  const token = await makeAccount('s33progress')
  const childId = await makeChild(token)
  const taskId = await makeTask(token, childId)
  const date = today()

  const before = itemOf(await reportOf(token, childId, date), taskId)
  assert.equal(before.status, 'PENDING')
  assert.equal(before.startedAt, null)
  assert.equal(before.endedAt, null)
  assert.equal(before.timeCorrected, false)

  const started = await request(`/children/${childId}/tasks/${taskId}/focus-sessions`, {
    token,
    method: 'POST',
    body: { deviceId: 's33', plannedMinutes: 5 },
  })
  assert.equal(started.status, 201)
  const running = itemOf(await reportOf(token, childId, date), taskId)
  assert.equal(running.status, 'IN_PROGRESS')
  assert.ok(running.startedAt, '进行中的任务要有开始时刻')
  assert.equal(running.endedAt, null)

  const finishedAt = new Date(Date.now() - 60000)
  await db.focusSession.update({
    where: { id: started.body.sessionId },
    data: { state: 'FINISHED', startedAt: new Date(finishedAt.getTime() - 60000), finishedAt, focusDurationSec: 60 },
  })
  const finished = itemOf(await reportOf(token, childId, date), taskId)
  assert.equal(finished.status, 'PENDING')
  assert.equal(new Date(finished.startedAt).toISOString(), new Date(finishedAt.getTime() - 60000).toISOString())
  assert.equal(new Date(finished.endedAt).toISOString(), finishedAt.toISOString())
})

test('S33 过去日期不出现进行中，未收口会话不算完成', async () => {
  const token = await makeAccount('s33past')
  const childId = await makeChild(token)
  const taskId = await makeTask(token, childId)
  const yesterday = new Date(Date.now() + 8 * 3600000 - DAY_MS).toISOString().slice(0, 10)
  await db.task.update({ where: { id: taskId }, data: { planDate: new Date(`${yesterday}T00:00:00Z`) } })
  const started = await request(`/children/${childId}/tasks/${taskId}/focus-sessions`, {
    token,
    method: 'POST',
    body: { deviceId: 's33past' },
  })
  assert.equal(started.status, 201)
  const yesterdayNoon = new Date(`${yesterday}T12:00:00+08:00`)
  await db.focusSession.update({
    where: { id: started.body.sessionId },
    data: { startedAt: yesterdayNoon, finishedAt: null, state: 'RUNNING' },
  })

  const item = itemOf(await reportOf(token, childId, yesterday), taskId)
  assert.equal(item.status, 'INCOMPLETE')
  assert.ok(item.startedAt)
  assert.equal(item.endedAt, null)
})

test('S33 人工修正起止后回执以修正为准，标记 timeCorrected，可清除回自动值', async () => {
  const token = await makeAccount('s33correct')
  const childId = await makeChild(token)
  const taskId = await makeTask(token, childId)
  const date = shanghaiDate(-1)
  await db.task.update({ where: { id: taskId }, data: { planDate: new Date(`${date}T00:00:00Z`) } })
  const start = atShanghai(date, '10:00')
  const end = atShanghai(date, '11:00')

  const corrected = await request(`/children/${childId}/tasks/${taskId}/time-correction`, {
    token,
    method: 'PUT',
    body: { date, startedAt: start.toISOString(), endedAt: end.toISOString() },
  })
  assert.equal(corrected.status, 200)
  const fixed = itemOf(corrected.body, taskId)
  assert.equal(fixed.timeCorrected, true)
  assert.equal(new Date(fixed.startedAt).toISOString(), start.toISOString())
  assert.equal(new Date(fixed.endedAt).toISOString(), end.toISOString())
  // 修正只改展示：专注时长与轮次不受影响
  assert.equal(fixed.sessionCount, 0)
  assert.equal(fixed.focusSeconds, 0)

  const cleared = await request(`/children/${childId}/tasks/${taskId}/time-correction`, {
    token,
    method: 'PUT',
    body: { date, startedAt: null, endedAt: null },
  })
  assert.equal(cleared.status, 200)
  const restored = itemOf(cleared.body, taskId)
  assert.equal(restored.timeCorrected, false)
  assert.equal(restored.startedAt, null)
  assert.equal(await db.taskTimeCorrection.count({ where: { taskId } }), 0)
})

test('S33 修正校验：结束早于开始、未来时刻、跨日、无效日期与跨孩子都拒绝', async () => {
  const token = await makeAccount('s33reject')
  const childId = await makeChild(token)
  const taskId = await makeTask(token, childId)
  const date = shanghaiDate(-1)
  const todayDate = today()
  const path = `/children/${childId}/tasks/${taskId}/time-correction`

  const reversed = await request(path, {
    token,
    method: 'PUT',
    body: { date, startedAt: atShanghai(date, '11:00').toISOString(), endedAt: atShanghai(date, '10:00').toISOString() },
  })
  assert.equal(reversed.status, 400)
  assert.equal(reversed.body.type, 'TASK_TIME_RANGE_INVALID')

  // 未来时刻：贴近当前时间往后取；若跨进明天，服务端按「跨日」拒绝也算正确（两条规则都该拦）。
  const future = await request(path, {
    token,
    method: 'PUT',
    body: { date: todayDate, startedAt: null, endedAt: new Date(Date.now() + 3600000).toISOString() },
  })
  assert.equal(future.status, 400)
  assert.ok(['TASK_TIME_IN_FUTURE', 'TASK_TIME_OUT_OF_DAY'].includes(future.body.type), future.body.type)

  // 跨日：今天的 00:05 不能写进昨天
  const outOfDay = await request(path, {
    token,
    method: 'PUT',
    body: { date, startedAt: null, endedAt: atShanghai(todayDate, '00:05').toISOString() },
  })
  assert.equal(outOfDay.status, 400)
  assert.equal(outOfDay.body.type, 'TASK_TIME_OUT_OF_DAY')

  const invalidDate = await request(path, { token, method: 'PUT', body: { date: '2026-02-30', startedAt: null, endedAt: null } })
  assert.equal(invalidDate.status, 400)
  assert.equal(invalidDate.body.type, 'TASK_DATE_INVALID')

  const other = await makeAccount('s33other')
  const denied = await request(path, { token: other, method: 'PUT', body: { date, startedAt: null, endedAt: atShanghai(date, '10:00').toISOString() } })
  assert.equal(denied.status, 403)
})

test('S33 修正按任务与日期唯一：同一天再次修改覆盖旧值，不影响别的日期', async () => {
  const token = await makeAccount('s33upsert')
  const childId = await makeChild(token)
  const taskId = await makeTask(token, childId)
  const date = shanghaiDate(-1)
  const path = `/children/${childId}/tasks/${taskId}/time-correction`

  const firstStart = atShanghai(date, '09:00')
  const start = atShanghai(date, '09:30')
  const end = atShanghai(date, '10:30')
  await request(path, { token, method: 'PUT', body: { date, startedAt: firstStart.toISOString(), endedAt: null } })
  const second = await request(path, { token, method: 'PUT', body: { date, startedAt: start.toISOString(), endedAt: end.toISOString() } })
  assert.equal(second.status, 200)
  assert.equal(await db.taskTimeCorrection.count({ where: { taskId } }), 1)
  const saved = await db.taskTimeCorrection.findFirstOrThrow({ where: { taskId } })
  assert.equal(saved.startedAt.toISOString(), start.toISOString())
  assert.equal(saved.endedAt.toISOString(), end.toISOString())
})
