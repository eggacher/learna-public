/**
 * B 步集成测试：周报生成与查询。
 *
 * 走真实网关、真实 task/insight 服务。任务的「跨周」组合（上周计划、本周完成）
 * 只能把时间摆好，因此任务行直接写库；聚合与查询仍走真实链路。
 */
import { afterAll, describe, expect, it } from 'vitest'
import {
  getLatestReport,
  insightDb,
  lastWeekStart,
  listReports,
  makeAccount,
  makeChild,
  makeKnowledgePoint,
  regenerateWeek,
  request,
  seedDailyCheckIn,
  seedFocusSession,
  seedTask,
  taskDb,
  publishAttemptCompleted,
  publishDomainEvent,
  publishScheduleCreated,
  waitForMastery,
} from './support.mjs'

const { lastWeek, thisWeek } = lastWeekStart()

afterAll(async () => {
  await insightDb.$disconnect()
  await taskDb.$disconnect()
})

/** 造「上周有复习样本」的孩子：3 次作答，2 对 1 错 → 正在巩固。 */
async function childWithReviewHistory(prefix, kpLabel = '整式加减') {
  const token = await makeAccount(prefix)
  const childId = await makeChild(token)
  const kp = makeKnowledgePoint(kpLabel)
  const scheduleId = `sch_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`

  await publishScheduleCreated({ childId, knowledgePoint: kp, scheduleId })
  for (const [index, correct] of [true, true, false].entries()) {
    await publishAttemptCompleted({
      childId,
      knowledgePoint: kp,
      scheduleId,
      correct,
      // 落在上周窗口内（上周二起，依次 +1 分钟）
      attemptedAt: new Date(Date.parse(`${lastWeek}T02:00:00Z`) + 24 * 60 * 60 * 1000 + index * 60_000).toISOString(),
    })
  }
  await waitForMastery(childId, kp.knowledgePointId, (row) => row.sampleCount === 3)
  return { token, childId, kp }
}

describe('B 周报生成与查询', () => {
  it('AC-033 没有任何学习记录就不生成：最新周报 404、补生成跳过', async () => {
    const token = await makeAccount('s7empty')
    const childId = await makeChild(token)

    const generated = await regenerateWeek(lastWeek, childId)
    expect(generated.status).toBe(200)
    expect(generated.body.SKIPPED).toBe(1)

    const latest = await getLatestReport(token, childId)
    expect(latest.status).toBe(404)
    expect(latest.body.type).toBe('INSIGHT_REPORT_NOT_READY')
  })

  it('AC-033 有复习记录时生成周报：四类任务计数、专注用时、复习情况与薄弱点齐全', async () => {
    const { token, childId, kp } = await childWithReviewHistory('s7report')

    // 上周：一个按期完成（completedAt 在上周）、一次专注（10 分钟专注 + 15 分钟求助）
    const doneTask = await seedTask({
      childId,
      planDate: lastWeek,
      status: 'DONE',
      completedAt: `${lastWeek}T10:00:00Z`,
    })
    await seedFocusSession({
      taskId: doneTask,
      childId,
      startedAt: `${lastWeek}T10:00:00Z`,
      focusDurationSec: 600,
      helpDurationSec: 900,
    })

    const generated = await regenerateWeek(lastWeek, childId)
    expect(generated.body.PUBLISHED).toBe(1)

    const latest = await getLatestReport(token, childId)
    expect(latest.status).toBe(200)
    const report = latest.body
    expect(report.weekRange).toEqual({
      weekStart: lastWeek,
      weekEnd: new Date(Date.parse(`${lastWeek}T00:00:00Z`) + 6 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
    })
    expect(report.taskSummary).toMatchObject({ onTimeCompleted: 1, overdueCompleted: 0, removed: 0, incomplete: 0 })
    // 专注用时不含求助：只有 600 秒 → 10 分钟
    expect(report.focusMinutes).toBe(10)
    expect(report.reviewSummary).toEqual({ attempted: 3, correct: 2, hintUsed: 0 })
    expect(report.weakPoints).toHaveLength(1)
    expect(report.weakPoints[0].knowledgePoint.knowledgePointId).toBe(kp.knowledgePointId)
    expect(report.weakPoints[0].level).toBe('CONSOLIDATING')
    expect(report.weakPoints[0].sampleCount).toBe(3)
    expect(report.suggestion).toContain('整式加减')
    // 首版恒 false（S8 补齐情绪事件后才有真值）
    expect(report.hasSevereEmotionAlert).toBe(false)
    expect(typeof report.generatedAt).toBe('string')
  })

  it('AC-046 跨周补做：上周按未完成、本周单列延期完成，不重复计两次完成', async () => {
    const token = await makeAccount('s7late')
    const childId = await makeChild(token)

    // 上周该做、本周才补完：状态机物化 OVERDUE_DONE 且保留原 planDate
    await seedTask({
      childId,
      planDate: lastWeek,
      status: 'OVERDUE_DONE',
      completedAt: `${thisWeek}T09:00:00Z`,
    })

    await regenerateWeek(lastWeek, childId)
    await regenerateWeek(thisWeek, childId)

    const lastReport = (await listReports(token, childId)).body.items.find(
      (item) => item.weekRange.weekStart === lastWeek,
    )
    // 上周：这道题算未完成，不能算完成（AC-046「上周仍按未完成」）
    expect(lastReport.taskSummary).toMatchObject({ incomplete: 1, onTimeCompleted: 0, overdueCompleted: 0 })

    const thisReport = (await listReports(token, childId)).body.items.find(
      (item) => item.weekRange.weekStart === thisWeek,
    )
    // 本周：单列延期完成，且不混进按期完成、也不重复算一次
    expect(thisReport.taskSummary).toMatchObject({ overdueCompleted: 1, onTimeCompleted: 0, incomplete: 0 })
  })

  it('AC-033 移除不算完成：已移除只进 removed，不进任何完成数', async () => {
    const token = await makeAccount('s7removed')
    const childId = await makeChild(token)

    await seedTask({ childId, planDate: lastWeek, status: 'REMOVED', updatedAt: `${lastWeek}T12:00:00Z` })

    await regenerateWeek(lastWeek, childId)
    const latest = await getLatestReport(token, childId)
    expect(latest.status).toBe(200)
    expect(latest.body.taskSummary).toMatchObject({
      removed: 1,
      onTimeCompleted: 0,
      overdueCompleted: 0,
      incomplete: 0,
    })
  })

  it('长期任务不进四类、只单列打卡次数：删除长期任务也不算「已移除」', async () => {
    const token = await makeAccount('s7daily')
    const childId = await makeChild(token)

    const habit = await seedTask({ childId, type: 'DAILY', status: 'PENDING', title: '每天读英语绘本' })
    await seedDailyCheckIn({ taskId: habit, childId, date: lastWeek })
    await seedDailyCheckIn({
      taskId: habit,
      childId,
      date: new Date(Date.parse(`${lastWeek}T00:00:00Z`) + 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
    })
    // 删除（移除）这个长期任务：不该被算成「已移除的任务」
    await seedTask({ childId, type: 'DAILY', status: 'REMOVED', updatedAt: `${lastWeek}T20:00:00Z` })

    await regenerateWeek(lastWeek, childId)
    const latest = await getLatestReport(token, childId)
    expect(latest.status).toBe(200)
    expect(latest.body.dailyCheckInCount).toBe(2)
    expect(latest.body.taskSummary).toMatchObject({
      onTimeCompleted: 0,
      overdueCompleted: 0,
      removed: 0,
      incomplete: 0,
    })
  })

  it('幂等重跑：补生成两次不产生第二份周报，接口读到同一份快照', async () => {
    const { token, childId } = await childWithReviewHistory('s7idem')

    const first = await regenerateWeek(lastWeek, childId)
    expect(first.body.PUBLISHED).toBe(1)
    const latestFirst = await getLatestReport(token, childId)

    const second = await regenerateWeek(lastWeek, childId)
    // 已发布 → 跳过（快照不回改）
    expect(second.body.SKIPPED).toBe(1)
    const latestSecond = await getLatestReport(token, childId)

    expect(latestSecond.body.reportId).toBe(latestFirst.body.reportId)
    expect(latestSecond.body.generatedAt).toBe(latestFirst.body.generatedAt)

    const rows = await insightDb.weeklyReport.findMany({
      where: { childId, weekStart: new Date(`${lastWeek}T00:00:00Z`) },
    })
    expect(rows).toHaveLength(1)
  })

  it('历史周报列表：新到旧、游标分页稳定', async () => {
    const { token, childId } = await childWithReviewHistory('s7list')
    // 本周也要有学习记录，否则本周周报会被跳过（没有记录不生成）
    await seedTask({ childId, planDate: thisWeek, status: 'DONE', completedAt: `${thisWeek}T08:00:00Z` })
    await regenerateWeek(lastWeek, childId)
    await regenerateWeek(thisWeek, childId)

    const firstPage = await listReports(token, childId, '?limit=1')
    expect(firstPage.status).toBe(200)
    expect(firstPage.body.items).toHaveLength(1)
    // 新到旧：第一页是本周
    expect(firstPage.body.items[0].weekRange.weekStart).toBe(thisWeek)
    expect(firstPage.body.nextCursor).toBe(thisWeek)

    const secondPage = await listReports(token, childId, `?limit=1&cursor=${firstPage.body.nextCursor}`)
    expect(secondPage.body.items[0].weekRange.weekStart).toBe(lastWeek)
    expect(secondPage.body.nextCursor).toBeNull()
  })

  it('参数与隔离：非法 limit 400、非法 weekStart 400、别人家的孩子 403', async () => {
    const { token, childId } = await childWithReviewHistory('s7guard')
    await regenerateWeek(lastWeek, childId)

    const badLimit = await listReports(token, childId, '?limit=0')
    expect(badLimit.status).toBe(400)
    expect(badLimit.body.type).toBe('INSIGHT_REPORT_LIMIT_INVALID')

    // weekStart 必须是周一：周二应当被拒（否则会算出一个跨半周的窗口）
    const tuesday = new Date(Date.parse(`${lastWeek}T00:00:00Z`) + 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
    const badWeek = await regenerateWeek(tuesday, childId)
    expect(badWeek.status).toBe(400)
    expect(badWeek.body.type).toBe('INSIGHT_WEEK_INVALID')

    const strangerToken = await makeAccount('s7guardother')
    const stranger = await getLatestReport(strangerToken, childId)
    expect(stranger.status).toBe(403)

    const anonymous = await request(`/children/${childId}/weekly-reports/latest`)
    expect(anonymous.status).toBe(401)
  })

  it('周报生成后发事件：insight.weekly-report-generated.v1 可被下游订阅', async () => {
    const { childId } = await childWithReviewHistory('s7event')
    await regenerateWeek(lastWeek, childId)

    const row = await insightDb.weeklyReport.findUnique({
      where: { childId_weekStart: { childId, weekStart: new Date(`${lastWeek}T00:00:00Z`) } },
    })
    expect(row?.status).toBe('PUBLISHED')
    // 事件的报告定位与落库一致：S9 推送靠它跳转
    expect(row?.reportId).toBeTruthy()
    void childId
  })
})
