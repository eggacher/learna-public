/**
 * S8 → S7 联验：重度情绪事件的消费与周报提示。
 *
 * 走真实 MQ 与真实消费进程：事件发布 → insight 落 alert（不存原话）→ 周报补生成时
 * hasSevereEmotionAlert 变真（拍板：本周出现过即提示）。
 */
import { afterAll, describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import {
  getLatestReport,
  insightDb,
  lastWeekStart,
  makeAccount,
  makeChild,
  makeKnowledgePoint,
  publishAttemptCompleted,
  publishDomainEvent,
  publishScheduleCreated,
  regenerateWeek,
  waitForMastery,
} from './support.mjs'

const { lastWeek } = lastWeekStart()

afterAll(async () => {
  await insightDb.$disconnect()
})

/** 上周有复习样本的孩子：周报才有内容可生成（没有学习记录会 SKIPPED）。 */
async function childWithLastWeekActivity(prefix) {
  const token = await makeAccount(prefix)
  const childId = await makeChild(token)
  const kp = makeKnowledgePoint('整式加减')
  const scheduleId = `sch_${randomUUID().replaceAll('-', '').slice(0, 20)}`
  await publishScheduleCreated({ childId, knowledgePoint: kp, scheduleId })
  await publishAttemptCompleted({
    childId,
    knowledgePoint: kp,
    scheduleId,
    correct: true,
    attemptedAt: new Date(Date.parse(`${lastWeek}T02:00:00Z`) + 24 * 60 * 60 * 1000).toISOString(),
  })
  await waitForMastery(childId, kp.knowledgePointId, (row) => row.sampleCount === 1)
  return { token, childId }
}

function severePayload(childId, overrides = {}) {
  return {
    sessionId: `ses_${randomUUID().replaceAll('-', '').slice(0, 20)}`,
    childId,
    messageId: `msg_${randomUUID().replaceAll('-', '').slice(0, 20)}`,
    signalLevel: 'SEVERE',
    // 落在上周窗口内，周报按这个时刻落窗
    detectedAt: new Date(Date.parse(`${lastWeek}T03:00:00Z`) + 24 * 60 * 60 * 1000).toISOString(),
    ...overrides,
  }
}

async function waitForAlert(messageId, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const row = await insightDb.severeEmotionAlert.findUnique({ where: { messageId } })
    if (row) return row
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  throw new Error(`等不到重度情绪记录：${messageId}`)
}

describe('S8 → S7 重度情绪提示', () => {
  it('重度事件落库后周报提示为真，只记定位与时刻不存原话', async () => {
    const { token, childId } = await childWithLastWeekActivity('s8sev')
    const payload = severePayload(childId)

    await publishDomainEvent('tutor.severe-emotion-detected.v1', payload)
    const alert = await waitForAlert(payload.messageId)

    expect(alert.childId).toBe(childId)
    expect(alert.sessionId).toBe(payload.sessionId)
    // 表里没有原文字段：周报只温和提示「本周出现过」，不引用孩子原话（PRD 4.6）
    expect(Object.keys(alert)).not.toContain('text')

    await regenerateWeek(lastWeek, childId)
    const report = await getLatestReport(token, childId)
    expect(report.status).toBe(200)
    expect(report.body.hasSevereEmotionAlert).toBe(true)
  })

  it('同一 messageId 重复投递只记一次', async () => {
    const { childId } = await childWithLastWeekActivity('s8sevidem')
    const payload = severePayload(childId)

    await publishDomainEvent('tutor.severe-emotion-detected.v1', payload)
    await waitForAlert(payload.messageId)
    await publishDomainEvent('tutor.severe-emotion-detected.v1', payload)
    // 至少一次投递：等到第二条被消费（去重表保证不会重复落，这里只等一个短窗口）
    await new Promise((resolve) => setTimeout(resolve, 1_500))

    const count = await insightDb.severeEmotionAlert.count({ where: { childId } })
    expect(count).toBe(1)
  })

  it('没有重度信号的周报提示为假', async () => {
    const { token, childId } = await childWithLastWeekActivity('s8nosig')
    await regenerateWeek(lastWeek, childId)
    const report = await getLatestReport(token, childId)
    expect(report.status).toBe(200)
    expect(report.body.hasSevereEmotionAlert).toBe(false)
  })
})
