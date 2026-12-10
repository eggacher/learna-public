/** 分类纠正跨服务链路：保留历史作答和复习进度，撤销错误学情归属。 */
import { afterAll, describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import { makeEnvelope } from '@server/bus'
import {
  bus, insightDb, internalToken, makeAccount, makeChild, mistakeDb, pickSkeletonKnowledgePoint,
  reviewDb, runInsightReconcile, seedAttemptTruth, seedMistakeTruth,
} from './support.mjs'

afterAll(async () => {
  await Promise.all([insightDb.$disconnect(), reviewDb.$disconnect(), mistakeDb.$disconnect()])
})

describe('知识点纠正跨服务', () => {
  it('错题撤销错误分类后，复习保留进度及原作答，学情排除错误归属且对账不恢复旧分类', async () => {
    const token = await makeAccount('s7classfix')
    const childId = await makeChild(token)
    const suffix = randomUUID().replaceAll('-', '').slice(0, 20)
    const mistakeId = `mis_${suffix}`
    const attemptId = `att_${suffix}`
    const scheduleId = `sch_${suffix}`
    const knowledgePoint = await pickSkeletonKnowledgePoint()
    await seedMistakeTruth({ childId, mistakeId, knowledgePointId: knowledgePoint.knowledgePointId })
    await mistakeDb.mistakeChunk.create({ data: {
      id: `chunk_${suffix}`, childId, mistakeId, chunkIndex: 0, chunkType: 'STEM', text: '原题', textHash: 'hash',
      subject: 'MATH', knowledgePointPath: '错误分类', strategyVersion: 'test',
    } })
    await mistakeDb.mistakeIndexJob.create({ data: {
      id: `job_${suffix}`, childId, mistakeId, strategyVersion: 'test', model: 'test', dim: 1, status: 'READY', chunkCount: 1,
    } })
    await reviewDb.reviewSchedule.create({ data: {
      id: scheduleId, childId, mistakeId, subject: 'MATH', knowledgePoint,
      firstReviewDate: new Date('2026-10-01'), nextReviewDate: new Date('2026-11-04'),
      repetition: 2, easeFactor: 2.6, intervalDays: 6,
    } })
    await seedAttemptTruth({ childId, mistakeId, attemptId, scheduleId, knowledgePoint, result: 'CORRECT' })
    expect((await runInsightReconcile({ childId })).status).toBe(200)
    expect((await insightDb.masterySample.findUniqueOrThrow({ where: { id: attemptId } })).knowledgePointId).toBe(knowledgePoint.knowledgePointId)

    const url = `${process.env.MISTAKE_URL ?? 'http://localhost:3004'}/internal/mistakes/${mistakeId}/classification-corrections`
    const body = { childId, expectedKnowledgePointId: knowledgePoint.knowledgePointId, reason: '测试：错误分类' }
    const unauthorized = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    expect(unauthorized.status).toBe(401)
    const wrongChild = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-internal-token': internalToken },
      body: JSON.stringify({ ...body, childId: 'different-child' }) })
    expect(wrongChild.status).toBe(404)
    const response = await fetch(url, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-internal-token': internalToken },
      body: JSON.stringify(body),
    })
    expect(response.status).toBe(200)
    const { correctionId } = await response.json()
    let attempt
    let sample
    for (let tries = 0; tries < 100; tries += 1) {
      attempt = await reviewDb.reviewAttempt.findUniqueOrThrow({ where: { id: attemptId } })
      sample = await insightDb.masterySample.findUniqueOrThrow({ where: { id: attemptId } })
      if (attempt.knowledgePointInvalidatedAt && sample.knowledgePointId === null) break
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    expect(attempt.knowledgePointInvalidatedAt).toBeTruthy()
    expect(attempt.mainKnowledgePoint.knowledgePointId).toBe(knowledgePoint.knowledgePointId)
    expect(attempt.result).toBe('CORRECT')
    expect(sample.knowledgePointId).toBeNull()
    const schedule = await reviewDb.reviewSchedule.findUniqueOrThrow({ where: { id: scheduleId } })
    expect(schedule.knowledgePoint).toBeNull()
    expect([schedule.repetition, schedule.easeFactor, schedule.intervalDays]).toEqual([2, 2.6, 6])
    expect((await mistakeDb.classificationCorrection.findUniqueOrThrow({ where: { id: correctionId } })).publishedAt).toBeTruthy()
    expect((await mistakeDb.mistakeEntry.findUniqueOrThrow({ where: { id: mistakeId } })).knowledgePointId).toBeNull()
    expect((await mistakeDb.mistakeChunk.findUniqueOrThrow({ where: { id: `chunk_${suffix}` } })).isActive).toBe(false)
    expect((await mistakeDb.mistakeIndexJob.findUniqueOrThrow({ where: { id: `job_${suffix}` } })).status).toBe('FAILED')
    const duplicate = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-internal-token': internalToken }, body: JSON.stringify(body) })
    expect(duplicate.status).toBe(409)

    // 模拟消费事件丢失：对账必须从错题纠正日志恢复，而不是只比较当前分类。
    await reviewDb.reviewAttempt.update({ where: { id: attemptId }, data: { knowledgePointInvalidatedAt: null } })
    await reviewDb.reviewSchedule.update({ where: { id: scheduleId }, data: { knowledgePoint, sourceVersion: 1 } })
    await insightDb.masterySample.update({ where: { id: attemptId }, data: { knowledgePointId: knowledgePoint.knowledgePointId } })
    const reviewReconcile = await fetch(`${process.env.REVIEW_URL ?? 'http://localhost:3006'}/internal/plan/reconcile?childId=${encodeURIComponent(childId)}`, {
      method: 'POST', headers: { 'x-internal-token': internalToken },
    })
    expect(reviewReconcile.status).toBe(200)
    expect((await reviewDb.reviewAttempt.findUniqueOrThrow({ where: { id: attemptId } })).knowledgePointInvalidatedAt).toBeTruthy()
    expect((await reviewDb.reviewSchedule.findUniqueOrThrow({ where: { id: scheduleId } })).knowledgePoint).toBeNull()
    expect((await runInsightReconcile({ childId })).status).toBe(200)
    expect((await insightDb.masterySample.findUniqueOrThrow({ where: { id: attemptId } })).knowledgePointId).toBeNull()
    const mastery = await insightDb.knowledgePointMastery.findUniqueOrThrow({ where: { childId_knowledgePointId: { childId, knowledgePointId: knowledgePoint.knowledgePointId } } })
    expect(mastery.sampleCount).toBe(0)

    const late = makeEnvelope({ eventType: 'mistake.mistake-collected.v1', actor: { type: 'SCHEDULER', id: 'test' },
      traceId: randomUUID(), childId, payload: { childId, mistakeId, subject: 'MATH', knowledgePoint,
        sourceRef: { type: 'DIRECT_PHOTO', photoId: mistakeId, revision: 1 }, collectedAt: new Date().toISOString(), version: 1 } })
    await bus.publish(late)
    for (let tries = 0; tries < 100; tries += 1) {
      const [reviewSeen, insightSeen] = await Promise.all([
        reviewDb.consumedEvent.findUnique({ where: { eventId: late.eventId } }),
        insightDb.consumedEvent.findUnique({ where: { eventId: late.eventId } }),
      ])
      if (reviewSeen && insightSeen) break
      if (tries === 99) throw new Error('旧事件未被两个服务消费')
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    expect((await reviewDb.reviewSchedule.findUniqueOrThrow({ where: { id: scheduleId } })).knowledgePoint).toBeNull()
    expect((await insightDb.mistakeRecord.findUniqueOrThrow({ where: { mistakeId } })).knowledgePointId).toBeNull()

    // 后续分类确认后可以恢复新题与索引；历史作答不能因此自动重新归到旧知识点。
    await mistakeDb.mistakeEntry.update({ where: { id: mistakeId }, data: {
      knowledgePointId: knowledgePoint.knowledgePointId, classificationStatus: 'CLASSIFIED', version: 3,
    } })
    const classified = makeEnvelope({ eventType: 'mistake.mistake-collected.v1', actor: { type: 'SCHEDULER', id: 'test' },
      traceId: randomUUID(), childId, payload: { ...late.payload, version: 3 } })
    await bus.publish(classified)
    for (let tries = 0; tries < 100; tries += 1) {
      const [reviewSeen, insightSeen] = await Promise.all([
        reviewDb.consumedEvent.findUnique({ where: { eventId: classified.eventId } }),
        insightDb.consumedEvent.findUnique({ where: { eventId: classified.eventId } }),
      ])
      if (reviewSeen && insightSeen) break
      if (tries === 99) throw new Error('分类完成事件未被两个服务消费')
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    expect((await reviewDb.reviewSchedule.findUniqueOrThrow({ where: { id: scheduleId } })).knowledgePoint.knowledgePointId).toBe(knowledgePoint.knowledgePointId)
    expect((await insightDb.mistakeRecord.findUniqueOrThrow({ where: { mistakeId } })).knowledgePointId).toBe(knowledgePoint.knowledgePointId)
    expect((await runInsightReconcile({ childId })).status).toBe(200)
    expect((await insightDb.masterySample.findUniqueOrThrow({ where: { id: attemptId } })).knowledgePointId).toBeNull()
  }, 30_000)
})
