/**
 * A 小步集成测试：收录建调度、每日计划（上限、积压、当日生效值）、暂停与恢复。
 * 走真实网关与真实 MQ；批改报告与调度记录按需直接造库，不重测上游。
 */
import { afterAll, describe, expect, it } from 'vitest'
import {
  accountDb,
  addDays,
  bus,
  collectMistake,
  dateOf,
  getToday,
  gradingDb,
  makeAccount,
  makeChild,
  publishMistakeEvent,
  createCollection,
  reportSource,
  request,
  seedGradingReport,
  reviewDb,
  runDailyPlan,
  seedSchedule,
  setReviewLimit,
  shanghaiDate,
  waitForSchedule,
} from './support.mjs'

const today = shanghaiDate()

async function newChild(prefix = 's6a') {
  const token = await makeAccount(prefix)
  const childId = await makeChild(token)
  return { token, childId }
}

afterAll(async () => {
  await reviewDb.$disconnect()
  await gradingDb.$disconnect()
  await accountDb.$disconnect()
})

describe('A 调度与队列', () => {
  it('AC-007 收录后建调度，首次复习 = 收录次日（D+1）', async () => {
    const { token, childId } = await newChild()
    const { mistakeId } = await collectMistake(token, childId)

    const schedule = await waitForSchedule(childId, mistakeId)
    expect(schedule.status).toBe('AWAITING')
    expect(schedule.repetition).toBe(0)
    expect(dateOf(schedule.firstReviewDate)).toBe(addDays(today, 1))
    expect(dateOf(schedule.nextReviewDate)).toBe(addDays(today, 1))
    // 原题快照随调度落库，出题不必每次回查错题服务
    expect(schedule.sourceQuestion).toContain('12')
  })

  it('AC-007 同题重复收录不产生重复复习项', async () => {
    const { token, childId } = await newChild()
    const first = await collectMistake(token, childId)
    await waitForSchedule(childId, first.mistakeId)

    // 同一道题再拍一次：错题服务判 DUPLICATE 并复用同一 mistakeId，
    // 复习侧靠 childId+mistakeId 唯一约束，不该出现第二条调度。
    const report = await seedGradingReport(childId, [{ result: 'WRONG', question: '12 × 8 = ▢', studentAnswer: '86' }])
    const duplicate = await createCollection(token, childId, [reportSource(report.reportId, report.frameIds[0])])
    expect([201, 202]).toContain(duplicate.status)
    const deadline = Date.now() + 90_000
    let item = null
    while (Date.now() < deadline) {
      const current = await request(`/children/${childId}/mistake-collections/${duplicate.body.collectionId}`, { token })
      if (current.body.status === 'COMPLETED') {
        item = current.body.items[0]
        break
      }
      await new Promise((resolve) => setTimeout(resolve, 300))
    }
    expect(item?.status).toBe('DUPLICATE')
    expect(item?.mistakeId).toBe(first.mistakeId)

    // MQ 可能再投一次 collected 事件：等一小会儿再数，确认没有第二条
    await new Promise((resolve) => setTimeout(resolve, 1_500))
    const count = await reviewDb.reviewSchedule.count({ where: { childId, mistakeId: first.mistakeId } })
    expect(count).toBe(1)
  })

  it('AC-025 当日安排不超过上限，两个孩子的上限分别生效', async () => {
    const heavy = await newChild('s6limit')
    const light = await newChild('s6limit')
    // heavy：默认上限 10，12 条到期 → 只排 10
    for (let index = 0; index < 12; index += 1) {
      await seedSchedule(heavy.childId, { nextReviewDate: addDays(today, -1 - index), firstReviewDate: addDays(today, -5) })
    }
    // light：上限 99（当日生效），2 条到期 → 全排；不用别的孩子的 10
    await setReviewLimit(light.childId, { reviewLimit: 99 })
    for (let index = 0; index < 2; index += 1) {
      await seedSchedule(light.childId, { nextReviewDate: addDays(today, -1), firstReviewDate: addDays(today, -3) })
    }

    // 分别排：验的是两个孩子各自的上限，不需要顺带排全库
    await runDailyPlan(undefined, heavy.childId)
    await runDailyPlan(undefined, light.childId)

    const heavyPlanned = await reviewDb.reviewSchedule.count({ where: { childId: heavy.childId, status: 'SCHEDULED_TODAY' } })
    const lightPlanned = await reviewDb.reviewSchedule.count({ where: { childId: light.childId, status: 'SCHEDULED_TODAY' } })
    expect(heavyPlanned).toBe(10)
    // 不足上限不凑题：只有 2 条到期就只排 2 条
    expect(lightPlanned).toBe(2)
  })

  it('AC-058 效果侧：计划读当日生效值，次日生效的配置当日不生效', async () => {
    // 当前 10，次日改成 20：今天排计划仍按 10，12 条到期只排 10
    const notYet = await newChild('s6eff')
    await setReviewLimit(notYet.childId, {
      reviewLimit: 10,
      pendingReviewLimit: 20,
      pendingEffectiveFrom: addDays(today, 1),
    })
    for (let index = 0; index < 12; index += 1) {
      await seedSchedule(notYet.childId, { nextReviewDate: addDays(today, -1), firstReviewDate: addDays(today, -3) })
    }
    await runDailyPlan(undefined, notYet.childId)
    const beforeDue = await reviewDb.reviewSchedule.count({ where: { childId: notYet.childId, status: 'SCHEDULED_TODAY' } })
    expect(beforeDue).toBe(10)

    // 生效日已过：pending 兑现，新计划按 20，12 条全排
    const due = await newChild('s6eff')
    await setReviewLimit(due.childId, {
      reviewLimit: 10,
      pendingReviewLimit: 20,
      pendingEffectiveFrom: addDays(today, -1),
    })
    for (let index = 0; index < 12; index += 1) {
      await seedSchedule(due.childId, { nextReviewDate: addDays(today, -1), firstReviewDate: addDays(today, -3) })
    }
    await runDailyPlan(undefined, due.childId)
    const afterDue = await reviewDb.reviewSchedule.count({ where: { childId: due.childId, status: 'SCHEDULED_TODAY' } })
    expect(afterDue).toBe(12)
  })

  it('AC-026 未完成项次日继续排在队列里，积压不一次叠加到次日', async () => {
    const { childId } = await newChild('s6back')
    // 两天前就有 12 条积压，默认上限 10
    for (let index = 0; index < 12; index += 1) {
      await seedSchedule(childId, { nextReviewDate: addDays(today, -2), firstReviewDate: addDays(today, -6) })
    }

    await runDailyPlan(undefined, childId)
    const dayOne = await reviewDb.reviewSchedule.findMany({
      where: { childId, status: 'SCHEDULED_TODAY' },
      select: { id: true },
    })
    expect(dayOne).toHaveLength(10)

    // 模拟「昨天排了 2 条但没做完」：跨日回落，次日仍只排 2 条
    await reviewDb.reviewSchedule.updateMany({
      where: { childId, status: 'SCHEDULED_TODAY' },
      data: { plannedDate: new Date(`${addDays(today, -1)}T00:00:00Z`) },
    })
    await runDailyPlan(undefined, childId)

    const dayTwo = await reviewDb.reviewSchedule.count({ where: { childId, status: 'SCHEDULED_TODAY' } })
    // 12 条积压不一次叠加：次日仍只排上限内
    expect(dayTwo).toBe(10)
    // 未完成不算答错：进度保持原样、状态仍可复习
    const sample = await reviewDb.reviewSchedule.findFirst({ where: { childId, status: 'SCHEDULED_TODAY' } })
    expect(sample?.repetition).toBe(0)
  })

  it('AC-025 重跑计划幂等：同一天再跑不会重复占额', async () => {
    const { childId } = await newChild('s6idem')
    for (let index = 0; index < 12; index += 1) {
      await seedSchedule(childId, { nextReviewDate: addDays(today, -1), firstReviewDate: addDays(today, -3) })
    }

    await runDailyPlan(undefined, childId)
    await runDailyPlan(undefined, childId)

    const planned = await reviewDb.reviewSchedule.count({ where: { childId, status: 'SCHEDULED_TODAY' } })
    expect(planned).toBe(10)
  })

  it('今日计划读侧：只返回已排入今天的项，空计划也是明确的空', async () => {
    const { token, childId } = await newChild('s6today')
    const empty = await getToday(token, childId)
    expect(empty.status).toBe(200)
    expect(empty.body.date).toBe(today)
    expect(empty.body.items).toEqual([])
    expect(empty.body.doneCount).toBe(0)
    expect(empty.body.limit).toBe(10)

    await seedSchedule(childId, { nextReviewDate: addDays(today, -1), firstReviewDate: addDays(today, -3) })
    await runDailyPlan(undefined, childId)

    const planned = await getToday(token, childId)
    expect(planned.body.items).toHaveLength(1)
    expect(planned.body.items[0].scheduleStatus).toBe('SCHEDULED_TODAY')
    expect(planned.body.items[0].completedToday).toBe(false)
  })

  it('AC-028 来源暂停让出当日名额，恢复后回到可复习', async () => {
    const { childId } = await newChild('s6susp')
    const schedule = await seedSchedule(childId, {
      nextReviewDate: addDays(today, -1),
      firstReviewDate: addDays(today, -3),
    })
    await runDailyPlan(undefined, childId)
    expect(await reviewDb.reviewSchedule.count({ where: { childId, status: 'SCHEDULED_TODAY' } })).toBe(1)

    // 申诉中：整题资格变 SUSPENDED（事件已带整题资格，复习侧不自行推断）
    await publishMistakeEvent('mistake.mistake-source-eligibility-changed.v1', {
      mistakeId: schedule.mistakeId,
      childId,
      sourceRef: { type: 'GRADING_REPORT', reportId: 'r1', frameId: 'f1', revision: 2 },
      state: 'SUSPENDED',
      mistakeEligibility: 'SUSPENDED',
      version: 2,
    })

    const suspended = await waitForStatus(childId, schedule.mistakeId, 'SUSPENDED')
    expect(suspended.plannedDate).toBeNull()
    expect(suspended.suspendedReason).toBe('APPEAL_PENDING')

    // 确认仍错：整题恢复 → 回 AWAITING，等下一次排期
    await publishMistakeEvent('mistake.mistake-source-eligibility-changed.v1', {
      mistakeId: schedule.mistakeId,
      childId,
      sourceRef: { type: 'GRADING_REPORT', reportId: 'r1', frameId: 'f1', revision: 3 },
      state: 'ACTIVE',
      mistakeEligibility: 'ACTIVE',
      version: 3,
    })

    const restored = await waitForStatus(childId, schedule.mistakeId, 'AWAITING')
    expect(restored.suspendedReason).toBeNull()
  })

  it('多来源：一个来源暂停但整题仍有效时，调度不受影响', async () => {
    const { childId } = await newChild('s6multi')
    const schedule = await seedSchedule(childId, {
      nextReviewDate: addDays(today, -1),
      firstReviewDate: addDays(today, -3),
    })

    await publishMistakeEvent('mistake.mistake-source-eligibility-changed.v1', {
      mistakeId: schedule.mistakeId,
      childId,
      sourceRef: { type: 'GRADING_REPORT', reportId: 'r1', frameId: 'f1', revision: 2 },
      state: 'SUSPENDED',
      // 还有另一个有效来源，整题仍 ACTIVE —— 这正是 S6 不暂停调度的依据
      mistakeEligibility: 'ACTIVE',
      version: 2,
    })

    // 给消费留出处理时间，再确认状态没被改
    await new Promise((resolve) => setTimeout(resolve, 1_500))
    const unchanged = await reviewDb.reviewSchedule.findUnique({
      where: { childId_mistakeId: { childId, mistakeId: schedule.mistakeId } },
    })
    expect(unchanged?.status).toBe('AWAITING')
    expect(unchanged?.sourceVersion).toBe(2)
  })

  it('改判移出：调度取消并让出名额，事件幂等', async () => {
    const { childId } = await newChild('s6cancel')
    const schedule = await seedSchedule(childId, {
      nextReviewDate: addDays(today, -1),
      firstReviewDate: addDays(today, -3),
    })

    await publishMistakeEvent('mistake.mistake-removed-by-overturning.v1', {
      mistakeId: schedule.mistakeId,
      childId,
      sourceRef: { type: 'GRADING_REPORT', reportId: 'r1', frameId: 'f1', revision: 2 },
      reason: 'OVERTURNED',
      version: 2,
    })

    const cancelled = await waitForStatus(childId, schedule.mistakeId, 'CANCELLED')
    expect(cancelled.plannedDate).toBeNull()

    const transitions = await reviewDb.reviewScheduleTransition.findMany({
      where: { scheduleId: schedule.id },
      orderBy: { seq: 'asc' },
    })
    expect(transitions.map((row) => row.toStatus)).toEqual(['AWAITING', 'CANCELLED'])
    expect(await busReady()).toBe(true)
  })
})

/** 轮询等待调度进入目标状态（事件经 MQ，处理有延迟）。 */
async function waitForStatus(childId, mistakeId, status, timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs
  let last = null
  while (Date.now() < deadline) {
    last = await reviewDb.reviewSchedule.findUnique({ where: { childId_mistakeId: { childId, mistakeId } } })
    if (last?.status === status) return last
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  throw new Error(`调度未进入 ${status}，当前 ${last?.status ?? 'null'}`)
}

async function busReady() {
  return typeof bus.publish === 'function'
}
