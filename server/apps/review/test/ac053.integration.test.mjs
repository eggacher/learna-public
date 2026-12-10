/**
 * AC-053 跨服务联验：改判移出后，复习调度必须消失、不作答也不该留进度。
 *
 * 链路：grading 发出「改判」事件 → mistake 把这道题置为 REMOVED_BY_OVERTURNING
 * → 发 mistake-removed-by-overturning → review 取消调度并作废受影响作答。
 *
 * 联验范围说明：grading 侧「申诉 → 判定翻转 → 发事件」由 grading 自己的用例覆盖
 * （`recheck-appeal.test.ts` 等，判定走模型不可确定）；这里从 grading 的事件边界接手，
 * 验的是 S5 与 S6 两个下游真的会随改判收敛——这正是 AC-053 的风险所在。
 */
import { randomUUID } from 'node:crypto'
import { afterAll, describe, expect, it } from 'vitest'
import {
  accountDb,
  addDays,
  collectMistake,
  createAttempt,
  makeAccount,
  makeChild,
  mistakeDb,
  publishDomainEvent,
  reviewDb,
  runDailyPlan,
  shanghaiDate,
  submitAttempt,
  waitForAttempt,
  waitForSchedule,
  pinCanonicalAttempt,
} from './support.mjs'

const today = shanghaiDate()

afterAll(async () => {
  await reviewDb.$disconnect()
  await accountDb.$disconnect()
  await mistakeDb.$disconnect()
})

describe('AC-053 改判移出联动', () => {
  it('真实收录的题被改判移出后：复习取消、作答作废、进度不留痕', async () => {
    const token = await makeAccount('ac053')
    const childId = await makeChild(token)
    // 走真实收录：来源是批改报告的某个题框，改判事件才找得到这条来源
    const collected = await collectMistake(token, childId, '12 × 8 = ▢')
    const schedule = await waitForSchedule(childId, collected.mistakeId)

    // 收录按 D+1 排，落到今天才能作答：把下次复习日提前一天再跑计划
    await reviewDb.reviewSchedule.update({
      where: { id: schedule.id },
      data: { nextReviewDate: new Date(`${addDays(today, -1)}T00:00:00Z`), status: 'AWAITING' },
    })
    await runDailyPlan(undefined, childId)
    const planned = await reviewDb.reviewSchedule.findUnique({ where: { id: schedule.id } })
    expect(planned?.status).toBe('SCHEDULED_TODAY')

    // 先答对一次，让进度真的推进（否则「作废后回滚」验不出东西）
    const created = await createAttempt(token, childId, schedule.id)
    // 题目与答案由测试钉住：判定结论不该随机环境里的出题/判定模型而变
    await pinCanonicalAttempt(created.body.attemptId)
    const submitted = await submitAttempt(token, childId, created.body.attemptId, { text: '104' })
    expect(submitted.body.result).toBe('CORRECT')
    const afterAnswer = await reviewDb.reviewSchedule.findUnique({ where: { id: schedule.id } })
    expect(afterAnswer?.repetition).toBe(1)
    expect(afterAnswer?.status).toBe('COMPLETED_TODAY')

    // 家长申诉成功 → 批改改判 → grading 发改判事件
    await publishDomainEvent('grading.overturned.v1', {
      reportId: collected.reportId,
      childId,
      frameId: collected.frameId,
      appealId: `apl_${randomUUID().slice(0, 12)}`,
      revision: 2,
    })

    // S5 侧：整题移出（该来源是唯一有效来源）
    const entryDeadline = Date.now() + 60_000
    let status = ''
    while (Date.now() < entryDeadline) {
      const entry = await mistakeDb.mistakeEntry.findUnique({ where: { id: collected.mistakeId } })
      status = entry?.status ?? ''
      if (status === 'REMOVED_BY_OVERTURNING') break
      await new Promise((resolve) => setTimeout(resolve, 300))
    }
    expect(status).toBe('REMOVED_BY_OVERTURNING')

    // S6 侧：调度取消并留痕
    const cancelled = await reviewDb.reviewSchedule.findUnique({ where: { id: schedule.id } })
    const deadline = Date.now() + 60_000
    let finalStatus = cancelled?.status
    while (Date.now() < deadline && finalStatus !== 'CANCELLED') {
      await new Promise((resolve) => setTimeout(resolve, 300))
      finalStatus = (await reviewDb.reviewSchedule.findUnique({ where: { id: schedule.id } }))?.status
    }
    expect(finalStatus).toBe('CANCELLED')

    const transitions = await reviewDb.reviewScheduleTransition.findMany({
      where: { scheduleId: schedule.id },
      orderBy: { seq: 'asc' },
    })
    expect(transitions.at(-1)?.reason).toBe('MISTAKE_REMOVED_BY_OVERTURNING')

    // 已判过的作答被作废：改判后它不再代表孩子的真实水平
    const attempt = await reviewDb.reviewAttempt.findUnique({ where: { id: created.body.attemptId } })
    expect(attempt?.status).toBe('INVALIDATED')
  })
})
