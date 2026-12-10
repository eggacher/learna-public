/**
 * C 小步集成测试：判定接进 SM-2、无效作答不推进、判定更正与作废回滚、对账、举一反三。
 * 断言直接看复习库的进度与迁移日志——进度错了孩子侧只表现为「题目一直很简单或一直不来」，
 * 必须靠库里的事实才看得见。
 */
import { afterAll, describe, expect, it } from 'vitest'
import {
  addDays,
  accountDb,
  attemptTruth,
  collectMistake,
  correctAttempt,
  createAttempt,
  createPractice,
  dateOf,
  getAttempt,
  hintAttempt,
  invalidateAttempt,
  makeAccount,
  makeChild,
  pinCanonicalAttempt,
  reviewDb,
  runDailyPlan,
  runReconcile,
  seedSchedule,
  shanghaiDate,
  submitAttempt,
  uploadReviewImage,
  waitForSchedule,
  waitForStatus,
  publishMistakeEvent,
} from './support.mjs'

const today = shanghaiDate()

/** 已排入今日的调度项（作答的前置条件）。 */
async function planned(prefix = 's6c') {
  const token = await makeAccount(prefix)
  const childId = await makeChild(token)
  const schedule = await seedSchedule(childId, {
    nextReviewDate: addDays(today, -1),
    firstReviewDate: addDays(today, -3),
  })
  await reviewDb.reviewSchedule.update({
    where: { id: schedule.id },
    data: { sourceQuestion: '12 × 8 = ▢', sourceStudentAnswer: '86', sourceExplanation: '先算 12×8' },
  })
  await runDailyPlan(undefined, childId)
  return { token, childId, scheduleId: schedule.id, mistakeId: schedule.mistakeId }
}

/** 作答一次：题目与标准答案由测试钉住，判定结论才可预期（见 pinCanonicalAttempt）。 */
async function answered(token, childId, scheduleId, text) {
  const created = await createAttempt(token, childId, scheduleId)
  await pinCanonicalAttempt(created.body.attemptId)
  const submitted = await submitAttempt(token, childId, created.body.attemptId, { text })
  expect(submitted.status).toBe(200)
  return { attemptId: created.body.attemptId, result: submitted.body.result }
}

/** 创建作答、钉住题目与答案，返回 attemptId。 */
async function readyAttempt(token, childId, scheduleId) {
  const created = await createAttempt(token, childId, scheduleId)
  await pinCanonicalAttempt(created.body.attemptId)
  return created.body.attemptId
}

afterAll(async () => {
  await reviewDb.$disconnect()
  await accountDb.$disconnect()
})

describe('C 进度接线与更正', () => {
  it('AC-027 答对推进：repetition+1、间隔按阶梯 3 天、状态进「今日已完成」', async () => {
    const { token, childId, scheduleId } = await planned('s6cok')
    const { result } = await answered(token, childId, scheduleId, '104')
    expect(result).toBe('CORRECT')

    const schedule = await reviewDb.reviewSchedule.findUnique({ where: { id: scheduleId } })
    expect(schedule?.status).toBe('COMPLETED_TODAY')
    expect(schedule?.repetition).toBe(1)
    expect(schedule?.intervalDays).toBe(3)
    expect(schedule?.easeFactor).toBeCloseTo(2.6, 5)
    // 下次复习 = 今天 + 3 天
    expect(dateOf(schedule.nextReviewDate)).toBe(addDays(today, 3))

    const transitions = await reviewDb.reviewScheduleTransition.findMany({
      where: { scheduleId },
      orderBy: { seq: 'asc' },
    })
    expect(transitions.map((row) => row.toStatus)).toEqual(['AWAITING', 'SCHEDULED_TODAY', 'COMPLETED_TODAY'])
    expect(transitions.at(-1)?.reason).toBe('ANSWER_CORRECT')
  })

  it('AC-027 答错：repetition 归零、间隔回 1 天、次日再考，且给出讲解', async () => {
    const { token, childId, scheduleId } = await planned('s6cbad')
    const { attemptId, result } = await answered(token, childId, scheduleId, '96')
    expect(result).toBe('WRONG')

    const schedule = await reviewDb.reviewSchedule.findUnique({ where: { id: scheduleId } })
    expect(schedule?.status).toBe('COMPLETED_TODAY')
    expect(schedule?.repetition).toBe(0)
    expect(schedule?.intervalDays).toBe(1)
    expect(schedule?.easeFactor).toBeCloseTo(2.3, 5)
    expect(dateOf(schedule.nextReviewDate)).toBe(addDays(today, 1))

    const detail = await getAttempt(token, childId, attemptId)
    expect(detail.body.explanation).toBe((await attemptTruth(attemptId)).explanation)
  })

  it('AC-028 判不了（拍照不清）不推进不重置：调度仍留在今日，可再交一次', async () => {
    const { token, childId, scheduleId } = await planned('s6cundet')
    const attemptId = await readyAttempt(token, childId, scheduleId)

    const upload = await uploadReviewImage(token, childId)
    const { imageId } = await upload.json()
    const submitted = await submitAttempt(token, childId, attemptId, { imageId })

    // 判定器是进程级配置：假判定给 UNDETERMINED，真模型可能给出明确结论。
    // 「判不了就不推进」只在真的判不了时成立，给出明确结论时走的是另一条分支。
    if (submitted.body.result === 'UNDETERMINED') {
      const schedule = await reviewDb.reviewSchedule.findUnique({ where: { id: scheduleId } })
      expect(schedule?.status).toBe('SCHEDULED_TODAY')
      expect(schedule?.repetition).toBe(0)
      expect(schedule?.intervalDays).toBe(1)
    }

    // 判不了之后还能重来一次：不推进不等于把孩子挡在外面
    const retry = await answered(token, childId, scheduleId, '104')
    expect(retry.result).toBe('CORRECT')
  })

  it('AC-062 用过提示的作答不推进进度，但记录保留', async () => {
    const { token, childId, scheduleId } = await planned('s6chint')
    const attemptId = await readyAttempt(token, childId, scheduleId)
    await hintAttempt(token, childId, attemptId)

    const submitted = await submitAttempt(token, childId, attemptId, { text: '104' })
    expect(submitted.body.result).toBe('CORRECT')

    const schedule = await reviewDb.reviewSchedule.findUnique({ where: { id: scheduleId } })
    expect(schedule?.status).toBe('SCHEDULED_TODAY')
    expect(schedule?.repetition).toBe(0)

    const attempt = await getAttempt(token, childId, attemptId)
    expect(attempt.body.hintUsed).toBe(true)
    expect(attempt.body.status).toBe('JUDGED')
  })

  it('判定更正：把「答错」更正为「答对」，进度按新结论重算且可追溯', async () => {
    const { token, childId, scheduleId } = await planned('s6ccorr')
    const first = await answered(token, childId, scheduleId, '96')
    expect(first.result).toBe('WRONG')

    const corrected = await correctAttempt(first.attemptId, 'CORRECT')
    expect(corrected.status).toBe(200)

    const schedule = await reviewDb.reviewSchedule.findUnique({ where: { id: scheduleId } })
    // 更正后按「答对」重算：repetition 1、间隔 3 天（EF 已因答错降过，回滚后应恢复为 2.5 起算）
    expect(schedule?.repetition).toBe(1)
    expect(schedule?.intervalDays).toBe(3)
    expect(dateOf(schedule.nextReviewDate)).toBe(addDays(today, 3))

    const attempts = await reviewDb.reviewAttempt.findMany({ where: { scheduleId }, orderBy: { id: 'asc' } })
    expect(attempts).toHaveLength(1)
    expect(attempts[0].result).toBe('CORRECT')
    expect(attempts[0].progressApplied).toBe(true)

    // 迁移日志留下「回滚」痕迹，符合 AC-028 可追溯
    const transitions = await reviewDb.reviewScheduleTransition.findMany({
      where: { scheduleId },
      orderBy: { seq: 'asc' },
    })
    expect(transitions.some((row) => row.reason?.startsWith('ROLLBACK_'))).toBe(true)
  })

  it('作废：判过的作答被作废后进度回滚到判定前，调度回到可复习', async () => {
    const { token, childId, scheduleId } = await planned('s6cinv')
    const first = await answered(token, childId, scheduleId, '104')
    expect(first.result).toBe('CORRECT')

    const invalidated = await invalidateAttempt(first.attemptId, 'GENERATION_INVALID')
    expect(invalidated.status).toBe(200)
    expect(invalidated.body.invalidated).toContain(first.attemptId)

    const schedule = await reviewDb.reviewSchedule.findUnique({ where: { id: scheduleId } })
    expect(schedule?.repetition).toBe(0)
    expect(schedule?.intervalDays).toBe(1)
    expect(schedule?.status).toBe('SCHEDULED_TODAY')

    const attempt = await reviewDb.reviewAttempt.findUnique({ where: { id: first.attemptId } })
    expect(attempt?.status).toBe('INVALIDATED')
    expect(attempt?.invalidatedReason).toBe('GENERATION_INVALID')
    expect(attempt?.progressApplied).toBe(false)
  })

  it('错题恢复：同一 scheduleId 回来并重置进度，历史作答保留', async () => {
    const { token, childId, scheduleId, mistakeId } = await planned('s6crest')
    await answered(token, childId, scheduleId, '104')
    // 直接改库模拟「已取消」，再用恢复事件验证同一行被复活并重置
    await reviewDb.reviewSchedule.update({ where: { id: scheduleId }, data: { status: 'CANCELLED' } })
    await publishMistakeEvent('mistake.mistake-restored.v1', {
      mistakeId,
      childId,
      sourceRef: { type: 'GRADING_REPORT', reportId: 'r1', frameId: 'f1', revision: 3 },
      version: 3,
    })

    const restored = await waitForStatus(childId, mistakeId, 'AWAITING')
    expect(restored.id).toBe(scheduleId)
    expect(restored.repetition).toBe(0)
    expect(restored.intervalDays).toBe(1)
    expect(dateOf(restored.nextReviewDate)).toBe(addDays(today, 1))

    const attempts = await reviewDb.reviewAttempt.findMany({ where: { scheduleId } })
    expect(attempts).toHaveLength(1)
    expect(attempts[0].status).toBe('JUDGED')
    void token
  })

  it('AC-019 举一反三：独立练习不挂调度、不占上限、不推进任何进度', async () => {
    // 举一反三要读真实错题快照，所以这条用例走真实收录链路，而不是假调度
    const token = await makeAccount('s6cprac')
    const childId = await makeChild(token)
    const collected = await collectMistake(token, childId)
    await waitForSchedule(childId, collected.mistakeId)
    const schedule = await waitForSchedule(childId, collected.mistakeId)
    const scheduleId = schedule.id
    const mistakeId = collected.mistakeId
    const before = await reviewDb.reviewSchedule.findUnique({ where: { id: scheduleId } })

    const practice = await createPractice(token, childId, mistakeId)
    expect(practice.status).toBe(201)
    await pinCanonicalAttempt(practice.body.practiceId)
    const practiceView = await getAttempt(token, childId, practice.body.practiceId)
    expect(practiceView.body.scheduleId).toBe('')
    expect(practiceView.body.question).toBeTruthy()

    const submitted = await submitAttempt(token, childId, practice.body.practiceId, { text: '104' })
    expect(submitted.body.status).toBe('JUDGED')

    const after = await reviewDb.reviewSchedule.findUnique({ where: { id: scheduleId } })
    expect(after?.status).toBe(before?.status)
    expect(after?.repetition).toBe(before?.repetition)
    const row = await reviewDb.reviewAttempt.findUnique({ where: { id: practice.body.practiceId } })
    expect(row?.scheduleId).toBeNull()
    expect(row?.progressApplied).toBe(false)
  })

  it('AC-019 举一反三：错题不存在或已失效时明确 404', async () => {
    const token = await makeAccount('s6cprac404')
    const childId = await makeChild(token)
    const missing = await createPractice(token, childId, 'mst_does_not_exist')
    expect(missing.status).toBe(404)
    expect(missing.body.type).toBe('REVIEW_MISTAKE_NOT_FOUND')
  })

  it('AC-028 状态机全迁移：排期 → 完成 → 跨日回落 → 暂停 → 恢复 → 取消，逐条留痕', async () => {
    const { token, childId, scheduleId, mistakeId } = await planned('s6cchain')
    expect(
      (await reviewDb.reviewSchedule.findUnique({ where: { id: scheduleId } }))?.status,
    ).toBe('SCHEDULED_TODAY')

    // 1) 有效作答 → COMPLETED_TODAY
    await answered(token, childId, scheduleId, '104')
    expect((await reviewDb.reviewSchedule.findUnique({ where: { id: scheduleId } }))?.status).toBe('COMPLETED_TODAY')

    // 2) 次日 05:00 计划：已完成项回落 AWAITING（进度保留，不回到首次）
    // 只排这个孩子：给全库排「明天」会影响真实用户的计划
    await runDailyPlan(addDays(today, 1), childId)
    const rolled = await reviewDb.reviewSchedule.findUnique({ where: { id: scheduleId } })
    expect(rolled?.status).toBe('AWAITING')
    expect(rolled?.repetition).toBe(1)
    expect(rolled?.plannedDate).toBeNull()

    // 3) 来源暂停 → SUSPENDED，并让出名额
    await publishMistakeEvent('mistake.mistake-source-eligibility-changed.v1', {
      mistakeId,
      childId,
      sourceRef: { type: 'GRADING_REPORT', reportId: 'r1', frameId: 'f1', revision: 5 },
      state: 'SUSPENDED',
      mistakeEligibility: 'SUSPENDED',
      version: 5,
    })
    await waitForStatus(childId, mistakeId, 'SUSPENDED')

    // 4) 整题恢复 → AWAITING（进度不重置：只有「错题恢复」才重置）
    await publishMistakeEvent('mistake.mistake-source-eligibility-changed.v1', {
      mistakeId,
      childId,
      sourceRef: { type: 'GRADING_REPORT', reportId: 'r1', frameId: 'f1', revision: 6 },
      state: 'ACTIVE',
      mistakeEligibility: 'ACTIVE',
      version: 6,
    })
    const restored = await waitForStatus(childId, mistakeId, 'AWAITING')
    expect(restored.repetition).toBe(1)

    // 5) 改判移出 → CANCELLED（终态）
    await publishMistakeEvent('mistake.mistake-removed-by-overturning.v1', {
      mistakeId,
      childId,
      sourceRef: { type: 'GRADING_REPORT', reportId: 'r1', frameId: 'f1', revision: 7 },
      reason: 'OVERTURNED',
      version: 7,
    })
    await waitForStatus(childId, mistakeId, 'CANCELLED')

    // 全链路逐条留痕，且没有非法跳步
    const transitions = await reviewDb.reviewScheduleTransition.findMany({
      where: { scheduleId },
      orderBy: { seq: 'asc' },
    })
    expect(transitions.map((row) => `${row.fromStatus ?? 'NEW'}->${row.toStatus}`)).toEqual([
      'NEW->AWAITING',
      'AWAITING->SCHEDULED_TODAY',
      'SCHEDULED_TODAY->COMPLETED_TODAY',
      'COMPLETED_TODAY->AWAITING',
      'AWAITING->SUSPENDED',
      'SUSPENDED->AWAITING',
      'AWAITING->CANCELLED',
    ])
  })

  it('对账：清单里没有的错题，其调度被取消并留痕', async () => {
    const token = await makeAccount('s6crecon')
    const childId = await makeChild(token)
    // 造一条「错题侧不存在」的调度（模拟收录事件后又被删干净）
    const ghost = await seedSchedule(childId, {
      nextReviewDate: addDays(today, -1),
      firstReviewDate: addDays(today, -3),
    })

    const result = await runReconcile(childId)
    expect(result.cancelled).toBeGreaterThanOrEqual(1)

    const schedule = await reviewDb.reviewSchedule.findUnique({ where: { id: ghost.id } })
    expect(schedule?.status).toBe('CANCELLED')
    const transitions = await reviewDb.reviewScheduleTransition.findMany({ where: { scheduleId: ghost.id }, orderBy: { seq: 'asc' } })
    expect(transitions.at(-1)?.reason).toBe('MISTAKE_CANCELLED')
  })

  it('对账：收录事件丢了也能按 collectedAt 补建调度（仍按 D+1）', async () => {
    const token = await makeAccount('s6crecon2')
    const childId = await makeChild(token)
    const collected = await collectMistake(token, childId)
    await waitForSchedule(childId, collected.mistakeId)

    // 模拟事件丢失：把调度删掉（先清子表，外键挡着），再让对账把它补回来
    const existing = await waitForSchedule(childId, collected.mistakeId)
    await reviewDb.reviewScheduleTransition.deleteMany({ where: { scheduleId: existing.id } })
    await reviewDb.reviewAttempt.deleteMany({ where: { scheduleId: existing.id } })
    await reviewDb.reviewSchedule.delete({ where: { id: existing.id } })
    const result = await runReconcile(childId)
    expect(result.backfilled).toBeGreaterThanOrEqual(1)

    const rebuilt = await waitForSchedule(childId, collected.mistakeId)
    expect(rebuilt.status).toBe('AWAITING')
    expect(dateOf(rebuilt.nextReviewDate)).toBe(addDays(today, 1))
  })
})
