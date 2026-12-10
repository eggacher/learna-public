/**
 * 学情页的 AI 推断线索：经真实网关读取错题服务聚合的结果。
 * 线索不进周报，也不参与掌握度与建议——本文件只验证展示数据的口径与降级。
 */
import { afterAll, expect, it } from 'vitest'
import { insightDb, makeAccount, makeChild, mistakeDb, request } from './support.mjs'

afterAll(async () => {
  await insightDb.$disconnect()
})

async function seedClue({ childId, id, knowledgePoint, errorType, collectedAt, errorReason = '这一步算错了' }) {
  await mistakeDb.mistakeEntry.create({
    data: {
      id,
      childId,
      subject: 'MATH',
      question: `学情推断线索 ${id}`,
      fingerprint: id,
      status: 'ACTIVE',
      knowledgePointId: knowledgePoint.id,
      classificationStatus: 'CLASSIFIED',
      collectedAt,
      inferredErrorReason: errorReason,
      inferredErrorType: errorType,
      inferredErrorStatus: 'READY',
    },
  })
}

it('学情页能取到按大类 + 知识点两层的推断线索，并带上样本数与日期跨度', async () => {
  const token = await makeAccount('clueview')
  const childId = await makeChild(token)
  const geometry = await mistakeDb.knowledgePoint.findFirstOrThrow({ where: { label: '几何体的认识' } })
  const yesterday = new Date(Date.now() - 86400000)

  await seedClue({ childId, id: `${childId}-1`, knowledgePoint: geometry, errorType: '概念理解错误', collectedAt: yesterday })
  await seedClue({ childId, id: `${childId}-2`, knowledgePoint: geometry, errorType: '漏情况', collectedAt: yesterday })

  const response = await request(`/children/${childId}/insights/inferred-error-clues`, { token })
  expect(response.status).toBe(200)
  expect(response.body.windowDays).toBe(14)
  expect(response.body.totalCount).toBe(2)
  const category = response.body.categories[0]
  expect(category.category).toBe(geometry.category)
  expect(category.count).toBe(2)
  expect(category.knowledgePoints[0]).toMatchObject({ label: '几何体的认识', count: 2 })
  expect(category.knowledgePoints[0].errorTypes).toHaveLength(2)
  // 日期跨度：同一天要能看出来，页面据此提示「同一天的题不算长期薄弱」
  expect(category.knowledgePoints[0].firstCollectedAt.slice(0, 10)).toBe(yesterday.toISOString().slice(0, 10))

  // 别的家长读不到
  const other = await makeAccount('clueviewother')
  expect((await request(`/children/${childId}/insights/inferred-error-clues`, { token: other })).status).toBe(403)
})

it('没有推断结果的题不进线索：学情侧不臆造', async () => {
  const token = await makeAccount('clueempty')
  const childId = await makeChild(token)
  const point = await mistakeDb.knowledgePoint.findFirstOrThrow({ where: { label: '绝对值' } })
  await mistakeDb.mistakeEntry.create({
    data: {
      id: `${childId}-plain`,
      childId,
      subject: 'MATH',
      question: '没有推断结果的题',
      fingerprint: `${childId}-plain`,
      status: 'ACTIVE',
      knowledgePointId: point.id,
      classificationStatus: 'CLASSIFIED',
      collectedAt: new Date(),
      inferredErrorStatus: 'NONE',
    },
  })

  const response = await request(`/children/${childId}/insights/inferred-error-clues`, { token })
  expect(response.status).toBe(200)
  expect(response.body).toMatchObject({ totalCount: 0, unclassifiedCount: 0, categories: [] })
})
