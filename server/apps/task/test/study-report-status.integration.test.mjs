/** S12 任务回执状态与上海日期归属的真实网关集成测试。 */
import { test } from 'vitest'
import assert from 'node:assert/strict'
import { newId } from '@server/http'
import { db, makeAccount, makeChild, makeTask, request } from './support.mjs'

const DAY_MS = 86400000

function shanghaiDate(offset) {
  return new Date(Date.now() + 8 * 3600000 + offset * DAY_MS).toISOString().slice(0, 10)
}

test('S12 按计划日展示延期完成和已移除，按轮次起始日统计专注', async () => {
  const token = await makeAccount('s12status')
  const childId = await makeChild(token)
  const completedTaskId = await makeTask(token, childId, { title: '补做', subject: 'MATH' })
  const removedTaskId = await makeTask(token, childId, { title: '移除', subject: 'ENGLISH' })
  const unfinishedTaskId = await makeTask(token, childId, { title: '未完成', subject: 'CHINESE' })
  const noFocusTaskId = await makeTask(token, childId, { title: '无专注记录', subject: 'MATH' })
  const yesterday = shanghaiDate(-1)
  const planDate = new Date(`${yesterday}T00:00:00Z`)
  await db.task.update({ where: { id: completedTaskId }, data: { planDate, status: 'OVERDUE_DONE', completedAt: new Date() } })
  await db.task.update({ where: { id: removedTaskId }, data: { planDate, status: 'REMOVED' } })
  await db.task.update({ where: { id: unfinishedTaskId }, data: { planDate, status: 'OVERDUE_PENDING' } })
  await db.task.update({ where: { id: noFocusTaskId }, data: { planDate, status: 'OVERDUE_PENDING' } })
  const focusPath = `/children/${childId}/tasks/${unfinishedTaskId}/focus-sessions`
  const started = await request(focusPath, { token, method: 'POST', body: { deviceId: 's12-status', plannedMinutes: 5 } })
  assert.equal(started.status, 201)
  const yesterdayInstant = new Date(`${yesterday}T12:00:00+08:00`)
  await db.focusSession.update({ where: { id: started.body.sessionId }, data: {
    state: 'FINISHED', startedAt: yesterdayInstant, finishedAt: new Date(yesterdayInstant.getTime() + 60000), focusDurationSec: 60,
  } })
  const response = await request(`/children/${childId}/tasks/daily-report?date=${yesterday}`, { token })
  assert.equal(response.status, 200)
  const byId = new Map(response.body.items.map((item) => [item.taskId, item]))
  assert.equal(byId.get(completedTaskId).status, 'OVERDUE_DONE')
  assert.ok(byId.get(completedTaskId).completedAt)
  assert.equal(byId.get(removedTaskId).status, 'REMOVED')
  assert.equal(byId.get(unfinishedTaskId).status, 'INCOMPLETE')
  assert.equal(byId.get(unfinishedTaskId).sessionCount, 1)
  assert.equal(byId.get(unfinishedTaskId).focusSeconds, 60)
  assert.equal(byId.get(noFocusTaskId).status, 'INCOMPLETE')
  assert.equal(byId.get(noFocusTaskId).sessionCount, 0)
})

test('S12 达成率使用上海七日边界、排除进行中轮次和无计划的历史轮次', async () => {
  const token = await makeAccount('s12window')
  const childId = await makeChild(token)
  const taskId = await makeTask(token, childId)
  const firstDay = shanghaiDate(-6)
  const windowStart = new Date(`${firstDay}T00:00:00+08:00`)
  const earlier = new Date(windowStart.getTime() - 1)
  await db.focusSession.createMany({ data: [
    { id: newId(), childId, taskId, deviceId: 'a', state: 'FINISHED', startedAt: windowStart, finishedAt: new Date(windowStart.getTime() + 1000), plannedMinutes: 10, focusDurationSec: 300 },
    { id: newId(), childId, taskId, deviceId: 'b', state: 'FINISHED', startedAt: earlier, finishedAt: windowStart, plannedMinutes: 10, focusDurationSec: 600 },
    { id: newId(), childId, taskId, deviceId: 'c', state: 'FINISHED', startedAt: new Date(), finishedAt: new Date(), plannedMinutes: null, focusDurationSec: 60 },
    { id: newId(), childId, taskId, deviceId: 'd', state: 'RUNNING', startedAt: new Date(), plannedMinutes: 10 },
  ] })
  const response = await request(`/children/${childId}/tasks/focus-achievement`, { token })
  assert.equal(response.status, 200)
  assert.equal(response.body.sessionCount, 1)
  assert.equal(response.body.plannedSeconds, 600)
  assert.equal(response.body.focusSeconds, 300)
  assert.equal(response.body.missingPlanCount, 1)
  assert.equal(response.body.achievementRate, 0.5)
})

test('S12 长期任务按当天打卡，不把其他日期的打卡当作今天完成', async () => {
  const token = await makeAccount('s12dailycheck')
  const childId = await makeChild(token)
  const taskId = await makeTask(token, childId, { title: '每日阅读', subject: 'CHINESE', type: 'DAILY' })
  const currentDate = shanghaiDate(0)
  const tomorrow = shanghaiDate(1)
  const before = await request(`/children/${childId}/tasks/daily-report?date=${currentDate}`, { token })
  assert.equal(before.body.items.find((item) => item.taskId === taskId)?.status, 'NOT_CHECKED_IN')
  const completed = await request(`/children/${childId}/tasks/${taskId}/complete`, { token, method: 'PATCH' })
  assert.equal(completed.status, 200)
  const after = await request(`/children/${childId}/tasks/daily-report?date=${currentDate}`, { token })
  assert.equal(after.body.items.find((item) => item.taskId === taskId)?.status, 'CHECKED_IN')
  const next = await request(`/children/${childId}/tasks/daily-report?date=${tomorrow}`, { token })
  assert.equal(next.body.items.find((item) => item.taskId === taskId)?.status, 'NOT_CHECKED_IN')
})
