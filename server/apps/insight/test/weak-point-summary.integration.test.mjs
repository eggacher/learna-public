/** S12 错题摘要经真实网关读取，分类线索不等于能力结论。 */
import { afterAll, expect, it } from 'vitest'
import { insightDb, makeAccount, makeChild, makeKnowledgePoint, request } from './support.mjs'

afterAll(async () => {
  await insightDb.$disconnect()
})

it('S12 近期错题计数排除移出记录，并如实展示未分类数量', async () => {
  const token = await makeAccount('s12weak')
  const childId = await makeChild(token)
  const point = makeKnowledgePoint('有理数运算')
  await insightDb.knowledgePointMastery.create({ data: {
    childId, knowledgePointId: point.knowledgePointId, subject: point.subject,
    category: point.category, topic: point.topic, label: point.label,
  } })
  await insightDb.mistakeRecord.createMany({ data: [
    { mistakeId: `${childId}-a`, childId, knowledgePointId: point.knowledgePointId, collectedAt: new Date() },
    { mistakeId: `${childId}-b`, childId, knowledgePointId: null, collectedAt: new Date() },
    { mistakeId: `${childId}-c`, childId, knowledgePointId: point.knowledgePointId, collectedAt: new Date(), removedAt: new Date() },
  ] })
  const result = await request(`/children/${childId}/insights/weak-point-summary`, { token })
  expect(result.status).toBe(200)
  expect(result.body.totalCount).toBe(2)
  expect(result.body.unclassifiedCount).toBe(1)
  expect(result.body.items[0].count).toBe(1)
  expect(result.body.items[0].lastSevenDaysCount).toBe(1)
  expect(result.body.summary).toContain('有理数运算 1 道')
  expect(result.body.summary).not.toContain('能力差')
  expect(result.body.items[0]).not.toHaveProperty('recentAccuracy')
  await insightDb.mistakeRecord.update({ where: { mistakeId: `${childId}-a` }, data: { knowledgePointId: null } })
  const corrected = await request(`/children/${childId}/insights/weak-point-summary`, { token })
  expect(corrected.body.unclassifiedCount).toBe(2)
  expect(corrected.body.items).toHaveLength(0)
  const other = await makeAccount('s12weakother')
  expect((await request(`/children/${childId}/insights/weak-point-summary`, { token: other })).status).toBe(403)
})

it('S12 错题摘要按上海十四日和七日日历窗计数，不把旧错题计入近期', async () => {
  const token = await makeAccount('s12weakwindow')
  const childId = await makeChild(token)
  const point = makeKnowledgePoint('分数加减')
  await insightDb.knowledgePointMastery.create({ data: {
    childId, knowledgePointId: point.knowledgePointId, subject: point.subject,
    category: point.category, topic: point.topic, label: point.label,
  } })
  const dayMs = 86400000
  const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10)
  const midnight = new Date(`${today}T00:00:00+08:00`).getTime()
  const firstDay = midnight - 13 * dayMs
  const seventhDay = midnight - 6 * dayMs
  await insightDb.mistakeRecord.createMany({ data: [
    { mistakeId: `${childId}-old`, childId, knowledgePointId: point.knowledgePointId, collectedAt: new Date(firstDay - 1) },
    { mistakeId: `${childId}-first`, childId, knowledgePointId: point.knowledgePointId, collectedAt: new Date(firstDay) },
    { mistakeId: `${childId}-middle`, childId, knowledgePointId: point.knowledgePointId, collectedAt: new Date(seventhDay - 1) },
    { mistakeId: `${childId}-recent`, childId, knowledgePointId: point.knowledgePointId, collectedAt: new Date(seventhDay) },
  ] })
  const result = await request(`/children/${childId}/insights/weak-point-summary`, { token })
  expect(result.status).toBe(200)
  expect(result.body.totalCount).toBe(3)
  expect(result.body.items[0].count).toBe(3)
  expect(result.body.items[0].lastSevenDaysCount).toBe(1)
})

it('S12 没有错题时显示真实空态，不伪造薄弱点', async () => {
  const token = await makeAccount('s12weakempty')
  const childId = await makeChild(token)
  const result = await request(`/children/${childId}/insights/weak-point-summary`, { token })
  expect(result.status).toBe(200)
  expect(result.body.totalCount).toBe(0)
  expect(result.body.items).toEqual([])
  expect(result.body.summary).toContain('还没有收录错题')
})
