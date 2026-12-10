/** S12 学情任务回执：经网关验证统计、空态和数据隔离。 */
import { test } from 'vitest'
import assert from 'node:assert/strict'
import { db, makeAccount, makeChild, makeTask, request } from './support.mjs'

function today() {
  return new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10)
}

test('S12 专注达成率排除无计划轮次，提前结束按实际时长计入', async () => {
  const token = await makeAccount('s12focus')
  const childId = await makeChild(token)
  const taskId = await makeTask(token, childId)
  const path = `/children/${childId}/tasks/${taskId}/focus-sessions`
  const started = await request(path, { token, method: 'POST', body: { deviceId: 's12', plannedMinutes: 10 } })
  assert.equal(started.status, 201)
  await db.focusSession.update({ where: { id: started.body.sessionId }, data: { state: 'FINISHED', finishedAt: new Date(), focusDurationSec: 300 } })
  const result = await request(`/children/${childId}/tasks/focus-achievement`, { token })
  assert.equal(result.status, 200)
  assert.equal(result.body.plannedSeconds, 600)
  assert.equal(result.body.focusSeconds, 300)
  assert.equal(result.body.achievementRate, 0.5)
  assert.equal(result.body.sessionCount, 1)
  const withoutPlan = await request(path, { token, method: 'POST', body: { deviceId: 's12' } })
  await db.focusSession.update({ where: { id: withoutPlan.body.sessionId }, data: { state: 'FINISHED', finishedAt: new Date(), focusDurationSec: 120 } })
  const withLegacy = await request(`/children/${childId}/tasks/focus-achievement`, { token })
  assert.equal(withLegacy.body.missingPlanCount, 1)
  assert.equal(withLegacy.body.achievementRate, 0.5)
})

test('S12 无轮次不返回百分比，按日期查询任务且跨账号禁止访问', async () => {
  const token = await makeAccount('s12daily')
  const childId = await makeChild(token)
  const taskId = await makeTask(token, childId)
  const focus = await request(`/children/${childId}/tasks/focus-achievement`, { token })
  assert.equal(focus.status, 200)
  assert.equal('achievementRate' in focus.body, false)
  const daily = await request(`/children/${childId}/tasks/daily-report?date=${today()}`, { token })
  assert.equal(daily.status, 200)
  assert.equal(daily.body.items.find((item) => item.taskId === taskId)?.status, 'PENDING')
  await request(`/children/${childId}/tasks/${taskId}`, { token, method: 'DELETE' })
  const afterRemoval = await request(`/children/${childId}/tasks/daily-report?date=${today()}`, { token })
  assert.equal(afterRemoval.body.items.find((item) => item.taskId === taskId)?.status, 'REMOVED')
  const other = await makeAccount('s12other')
  assert.equal((await request(`/children/${childId}/tasks/focus-achievement`, { token: other })).status, 403)
  assert.equal((await request(`/children/${childId}/tasks/daily-report?date=2026-02-30`, { token })).status, 400)
})
