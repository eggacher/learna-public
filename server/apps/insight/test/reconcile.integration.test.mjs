/**
 * C 步：历史回补对账（真实网关 + 真实 review/mistake 服务）。
 *
 * 模拟「事件丢了」的方式：真相直接写进上游库，本服务不收到任何事件。
 * 数据上这与「MQ 丢了一条事件」完全等价——本服务没样本、上游有那一行。
 * 对账只认上游现状，所以这类缺口必须能被补齐，且终态永不被复活。
 */
import { afterAll, describe, expect, it } from 'vitest'
import {
  forgetProjection,
  internalToken,
  getInsights,
  insightDb,
  makeAccount,
  makeChild,
  mistakeDb,
  pickSkeletonKnowledgePoint,
  reviewDb,
  runInsightReconcile,
  seedAttemptTruth,
  seedMistakeTruth,
} from './support.mjs'

afterAll(async () => {
  await insightDb.$disconnect()
  await reviewDb.$disconnect()
  await mistakeDb.$disconnect()
})

/** 造一个「上游有真相、本服务什么都没收到」的孩子。 */
async function lostEventsChild(prefix) {
  const token = await makeAccount(prefix)
  const childId = await makeChild(token)
  const knowledgePoint = await pickSkeletonKnowledgePoint()
  const mistakeId = `mis_${childId.slice(-8)}`
  const knowledgePointId = await seedMistakeTruth({
    childId,
    mistakeId,
    knowledgePointId: knowledgePoint.knowledgePointId,
  })
  const attemptId = `att_${childId.slice(-10)}A1`

  await seedAttemptTruth({
    childId,
    attemptId,
    mistakeId,
    knowledgePoint,
    result: 'CORRECT',
  })
  return { token, childId, knowledgePoint, knowledgePointId, mistakeId, attemptId }
}

describe('C 历史回补对账', () => {
  it('事件丢了：对账按上游真相补出样本与错题记录，学情能查到', async () => {
    const { token, childId, knowledgePoint, mistakeId, attemptId } = await lostEventsChild('s7recon')

    // 前置：本服务确实什么都没有（等价于事件全丢）
    expect(await insightDb.masterySample.count({ where: { childId } })).toBe(0)

    const run = await runInsightReconcile({ childId })
    expect(run.status).toBe(200)
    expect(run.body.samplesCreated).toBe(1)

    const sample = await insightDb.masterySample.findUnique({ where: { id: attemptId } })
    expect(sample?.state).toBe('ACTIVE')
    expect(sample?.correct).toBe(true)

    const record = await insightDb.mistakeRecord.findUnique({ where: { mistakeId } })
    expect(record?.removedAt).toBeNull()

    const insights = await getInsights(token, childId)
    expect(insights.status).toBe(200)
    const row = insights.body.items.find(
      (item) => item.knowledgePointId === knowledgePoint.knowledgePointId,
    )
    // 1 次样本：数据不足、不返回正确率（AC-060）
    expect(row.level).toBe('INSUFFICIENT_DATA')
    expect(row.sampleCount).toBe(1)
    expect(row.recentAccuracy).toBeUndefined()
    expect(row.collectedMistakeCount).toBe(1)
    void mistakeId
  })

  it('对账可重复跑：第二次不再新建样本，数字不变', async () => {
    const { childId, attemptId } = await lostEventsChild('s7recon2')
    await runInsightReconcile({ childId })
    const second = await runInsightReconcile({ childId })

    expect(second.body.samplesCreated).toBe(0)
    expect(second.body.samplesInvalidated).toBe(0)
    const samples = await insightDb.masterySample.findMany({ where: { childId } })
    expect(samples).toHaveLength(1)
    expect(samples[0].id).toBe(attemptId)
  })

  it('AC-024 上游已作废的作答不会被补成有效样本', async () => {
    const token = await makeAccount('s7recon3')
    const childId = await makeChild(token)
    const knowledgePoint = await pickSkeletonKnowledgePoint()
    const mistakeId = `mis_${childId.slice(-8)}`
    await seedMistakeTruth({ childId, mistakeId, knowledgePointId: knowledgePoint.knowledgePointId })
    await seedAttemptTruth({
      childId,
      attemptId: `att_${childId.slice(-10)}B1`,
      mistakeId,
      knowledgePoint,
      result: 'CORRECT',
      invalidated: true,
    })

    await runInsightReconcile({ childId })

    const samples = await insightDb.masterySample.findMany({ where: { childId } })
    expect(samples).toHaveLength(1)
    expect(samples[0].state).toBe('INVALIDATED')

    const insights = await getInsights(token, childId)
    const row = insights.body.items.find(
      (item) => item.knowledgePointId === knowledgePoint.knowledgePointId,
    )
    // 作废样本不计入：仍然数据不足
    expect(row.sampleCount).toBe(0)
    expect(row.level).toBe('INSUFFICIENT_DATA')
  })

  it('终态不可复活：上游「看起来又有效」也不能把 INVALIDATED 拉回 ACTIVE', async () => {
    const { childId, attemptId } = await lostEventsChild('s7recon4')
    await runInsightReconcile({ childId })
    expect((await insightDb.masterySample.findUnique({ where: { id: attemptId } }))?.state).toBe('ACTIVE')

    // 上游改判作废 → 对账收敛成 INVALIDATED
    await reviewDb.reviewAttempt.update({
      where: { id: attemptId },
      data: { status: 'INVALIDATED', invalidatedReason: 'CORRECTED' },
    })
    const invalidating = await runInsightReconcile({ childId })
    expect(invalidating.body.samplesInvalidated).toBe(1)
    expect((await insightDb.masterySample.findUnique({ where: { id: attemptId } }))?.state).toBe('INVALIDATED')

    // 上游状态被改回「正常」（异常运维/回滚）→ 对账仍不得复活终态
    await reviewDb.reviewAttempt.update({ where: { id: attemptId }, data: { status: 'JUDGED' } })
    const afterRevive = await runInsightReconcile({ childId })
    expect(afterRevive.body.samplesRestored).toBe(0)
    expect((await insightDb.masterySample.findUnique({ where: { id: attemptId } }))?.state).toBe('INVALIDATED')
  })

  it('AC-024 申诉暂停：对账把样本置 EXCLUDED，恢复后回到 ACTIVE', async () => {
    const { childId, attemptId, mistakeId } = await lostEventsChild('s7recon5')
    await runInsightReconcile({ childId })

    await mistakeDb.mistakeSource.updateMany({ where: { mistakeId }, data: { eligibility: 'SUSPENDED' } })
    const suspending = await runInsightReconcile({ childId })
    expect(suspending.body.samplesExcluded).toBe(1)
    expect((await insightDb.masterySample.findUnique({ where: { id: attemptId } }))?.state).toBe('EXCLUDED')

    await mistakeDb.mistakeSource.updateMany({ where: { mistakeId }, data: { eligibility: 'ACTIVE' } })
    const restoring = await runInsightReconcile({ childId })
    expect(restoring.body.samplesRestored).toBe(1)
    expect((await insightDb.masterySample.findUnique({ where: { id: attemptId } }))?.state).toBe('ACTIVE')
  })

  it('AC-053 改判移出（错题不在清单里）：样本作废、错题记录标移出、学情不再计入', async () => {
    const token = await makeAccount('s7recon6')
    const childId = await makeChild(token)
    const knowledgePoint = await pickSkeletonKnowledgePoint()
    const mistakeId = `mis_${childId.slice(-8)}`
    await seedMistakeTruth({ childId, mistakeId, knowledgePointId: knowledgePoint.knowledgePointId })
    const attemptId = `att_${childId.slice(-10)}C1`
    await seedAttemptTruth({ childId, attemptId, mistakeId, knowledgePoint })

    await runInsightReconcile({ childId })
    expect((await insightDb.masterySample.findUnique({ where: { id: attemptId } }))?.state).toBe('ACTIVE')

    // 上游把错题移出（订单里不再返回它）
    await mistakeDb.mistakeSource.deleteMany({ where: { mistakeId } })
    await mistakeDb.mistakeEntry.delete({ where: { id: mistakeId } })

    const run = await runInsightReconcile({ childId })
    expect(run.body.samplesInvalidated).toBe(1)

    const sample = await insightDb.masterySample.findUnique({ where: { id: attemptId } })
    expect(sample?.state).toBe('INVALIDATED')
    const record = await insightDb.mistakeRecord.findUnique({ where: { mistakeId } })
    expect(record?.removedAt).not.toBeNull()

    const insights = await getInsights(token, childId)
    const row = insights.body.items.find(
      (item) => item.knowledgePointId === knowledgePoint.knowledgePointId,
    )
    expect(row.sampleCount).toBe(0)
    expect(row.collectedMistakeCount).toBe(0)
  })

  it('全量回补能看见「没有本地档案」的孩子（档案事件发生在上线之前）', async () => {
    // 只写上游真相、不进 ChildRegistry：模拟「孩子档案事件早于学情服务上线」
    const orphanChildId = `01ORPHAN${Date.now().toString().slice(-10)}`
    const knowledgePoint = await pickSkeletonKnowledgePoint()
    const mistakeId = `mis_orphan_${Date.now()}`
    await seedMistakeTruth({ childId: orphanChildId, mistakeId, knowledgePointId: knowledgePoint.knowledgePointId })
    await seedAttemptTruth({
      childId: orphanChildId,
      attemptId: `att_orphan_${Date.now()}`,
      mistakeId,
      knowledgePoint,
    })
    expect(await insightDb.childRegistry.count({ where: { childId: orphanChildId } })).toBe(0)

    const response = await fetch(
      `${process.env.REVIEW_INTERNAL_URL ?? 'http://localhost:3006'}/internal/review-attempts/children`,
      { headers: { 'x-internal-token': internalToken } },
    )
    expect(response.status).toBe(200)
    const body = (await response.json())
    // 全量对账的遍历入口必须能枚举到他，否则历史回补永远漏掉这批孩子
    expect(body.childIds).toContain(orphanChildId)

    const run = await runInsightReconcile({ childId: orphanChildId })
    expect(run.body.samplesCreated).toBe(1)
    expect(await insightDb.masterySample.count({ where: { childId: orphanChildId } })).toBe(1)
  })

  it('对账不会凭空造投影：上游什么都没有时学情为空，也不报错', async () => {
    const token = await makeAccount('s7recon7')
    const childId = await makeChild(token)

    const run = await runInsightReconcile({ childId })
    expect(run.status).toBe(200)
    expect(run.body.samplesCreated).toBe(0)

    const insights = await getInsights(token, childId)
    expect(insights.status).toBe(200)
    expect(insights.body.items).toHaveLength(0)
    void forgetProjection
  })
})
