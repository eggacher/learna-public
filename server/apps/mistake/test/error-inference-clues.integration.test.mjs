/**
 * 学情用的「AI 推断线索」聚合：按大类 → 知识点两层，带样本数与日期跨度。
 * 只看有推断结果、在窗口内、未移出的错题；没归类的不猜标签，单独计数。
 */
import { expect, it } from 'vitest'
import { makeAccount, makeChild, mistakeDb, mistakeUrl } from './support.mjs'

const token = process.env.INTERNAL_TOKEN ?? 'dev-internal-change-me'

function cluesOf(query, { internal = token } = {}) {
  return fetch(`${mistakeUrl}/internal/mistakes/error-inference-clues${query}`, {
    headers: internal ? { 'x-internal-token': internal } : {},
  })
}

/** 造一条已有推断结果的错题：知识点与错因类型都是外键/枚举，必须真实存在。 */
async function seedClue({
  childId,
  id,
  knowledgePointId = null,
  errorType = '概念理解错误',
  errorReason = '把 −1 排除在负数之外',
  collectedAt = new Date(),
  status = 'ACTIVE',
  inferredStatus = 'READY',
}) {
  await mistakeDb.mistakeEntry.create({
    data: {
      id,
      childId,
      subject: 'MATH',
      question: `推断线索测试题 ${id}`,
      fingerprint: id,
      status,
      knowledgePointId,
      classificationStatus: knowledgePointId ? 'CLASSIFIED' : 'UNCLASSIFIED',
      collectedAt,
      inferredErrorReason: errorReason,
      inferredErrorType: errorType,
      inferredErrorStatus: inferredStatus,
    },
  })
}

it('按大类与知识点两层汇总，带错因类型计数与日期跨度', async () => {
  const owner = await makeAccount('clue-group')
  const childId = await makeChild(owner)
  const geometry = await mistakeDb.knowledgePoint.findFirstOrThrow({
    where: { label: '几何体的认识' },
  })
  const algebra = await mistakeDb.knowledgePoint.findFirstOrThrow({
    where: { label: '有理数的意义与分类' },
  })
  const firstDay = new Date(Date.now() - 2 * 86400000)
  const lastDay = new Date(Date.now() - 86400000)

  await seedClue({ childId, id: `${childId}-g1`, knowledgePointId: geometry.id, errorType: '概念理解错误', collectedAt: firstDay })
  await seedClue({ childId, id: `${childId}-g2`, knowledgePointId: geometry.id, errorType: '漏情况', collectedAt: lastDay })
  await seedClue({ childId, id: `${childId}-g3`, knowledgePointId: geometry.id, errorType: '漏情况', collectedAt: lastDay })
  await seedClue({ childId, id: `${childId}-a1`, knowledgePointId: algebra.id, errorType: '审题错误', collectedAt: lastDay })
  // 以下四条都不该进结果：没归类（单独计数）、判不出（无错因）、已移出、超出窗口
  await seedClue({ childId, id: `${childId}-u1`, collectedAt: lastDay })
  await seedClue({ childId, id: `${childId}-n1`, knowledgePointId: geometry.id, errorReason: null, errorType: null, collectedAt: lastDay })
  await seedClue({ childId, id: `${childId}-r1`, knowledgePointId: geometry.id, collectedAt: lastDay, status: 'REMOVED_BY_OVERTURNING' })
  await seedClue({ childId, id: `${childId}-o1`, knowledgePointId: geometry.id, collectedAt: new Date(Date.now() - 40 * 86400000) })

  const response = await cluesOf(`?childId=${childId}`)
  expect(response.status).toBe(200)
  const body = await response.json()

  expect(body).toMatchObject({ windowDays: 14, totalCount: 5, unclassifiedCount: 1 })
  // 大类按题数排序：图形与几何 3、数与代数 1
  expect(body.categories.map((category) => [category.category, category.count])).toEqual([
    [geometry.category, 3],
    [algebra.category, 1],
  ])
  const geometryClues = body.categories[0].knowledgePoints[0]
  expect(geometryClues.label).toBe('几何体的认识')
  expect(geometryClues.count).toBe(3)
  // 错因类型按次数排序：漏情况 2 在前
  expect(geometryClues.errorTypes).toEqual([
    { errorType: '漏情况', count: 2 },
    { errorType: '概念理解错误', count: 1 },
  ])
  // 日期跨度给出真实区间，页面据此提示「同一天的题不算长期薄弱」
  expect(geometryClues.firstCollectedAt.slice(0, 10)).toBe(firstDay.toISOString().slice(0, 10))
  expect(geometryClues.lastCollectedAt.slice(0, 10)).toBe(lastDay.toISOString().slice(0, 10))
})

it('按孩子隔离：读不到别人的推断线索', async () => {
  const owner = await makeAccount('clue-a')
  const childId = await makeChild(owner)
  const other = await makeAccount('clue-b')
  const otherChild = await makeChild(other)
  const point = await mistakeDb.knowledgePoint.findFirstOrThrow({ where: { label: '绝对值' } })

  await seedClue({ childId, id: `${childId}-1`, knowledgePointId: point.id })
  await seedClue({ childId: otherChild, id: `${otherChild}-1`, knowledgePointId: point.id })

  const mine = await (await cluesOf(`?childId=${childId}`)).json()
  expect(mine.totalCount).toBe(1)
  const theirs = await (await cluesOf(`?childId=${otherChild}`)).json()
  expect(theirs.totalCount).toBe(1)
})

it('参数与令牌校验：缺 childId、days 越界直接 400，无令牌 401', async () => {
  const owner = await makeAccount('clue-guard')
  const childId = await makeChild(owner)

  expect((await cluesOf('')).status).toBe(400)
  expect((await cluesOf('?childId=')).status).toBe(400)
  expect((await cluesOf(`?childId=${childId}&days=0`)).status).toBe(400)
  expect((await cluesOf(`?childId=${childId}&days=abc`)).status).toBe(400)
  expect((await cluesOf(`?childId=${childId}&days=15`)).status).toBe(200)
  expect((await cluesOf(`?childId=${childId}`, { internal: '' })).status).toBe(401)
})
