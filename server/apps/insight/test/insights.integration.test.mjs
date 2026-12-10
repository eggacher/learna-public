/**
 * A 步集成测试：知识点学情投影（事件消费 → 样本 → 分档 → 查询）。
 *
 * 走真实网关、真实 RabbitMQ 与真实消费进程，但**不依赖模型类配置**：
 * 上游事件由测试直接发布（review/mistake 的事件形状已定稿），
 * 分类器与出题器是进程级开关，测试不该赌它们的输出。
 */
import { afterAll, describe, expect, it } from 'vitest'
import {
  getInsights,
  insightDb,
  makeAccount,
  makeChild,
  makeKnowledgePoint,
  publishAttemptCompleted,
  publishDomainEvent,
  publishScheduleCreated,
  request,
  waitFor,
  waitForMastery,
  waitForSampleState,
} from './support.mjs'

afterAll(async () => {
  await insightDb.$disconnect()
})

/** 找列表中某个知识点的行；找不到就是断言失败，别静默返回 undefined。 */
function rowOf(body, knowledgePointId) {
  const found = body.items.find((item) => item.knowledgePointId === knowledgePointId)
  expect(found, `列表里没有知识点 ${knowledgePointId}`).toBeTruthy()
  return found
}

describe('A 知识点学情投影与查询', () => {
  it('AC-023 新调度建投影：数据不足、0 样本，且不下发 recentAccuracy 字段', async () => {
    const token = await makeAccount('s7proj')
    const childId = await makeChild(token)
    const kp = makeKnowledgePoint('多位数的乘法')

    await publishScheduleCreated({ childId, knowledgePoint: kp })
    await waitForMastery(childId, kp.knowledgePointId, () => true)

    const result = await getInsights(token, childId)
    expect(result.status).toBe(200)
    const row = rowOf(result.body, kp.knowledgePointId)
    expect(row.level).toBe('INSUFFICIENT_DATA')
    expect(row.sampleCount).toBe(0)
    expect(row.label).toBe('多位数的乘法')
    // 关键：数据不足时连字段都不能有，前端拿不到 0 去画「掌握 0%」
    expect('recentAccuracy' in row).toBe(false)
    expect(typeof result.body.generatedAt).toBe('string')
  })

  it('AC-023 知识点为空的调度不建投影：不凭 id 造一个没有名字的空壳', async () => {
    const token = await makeAccount('s7nokp')
    const childId = await makeChild(token)
    const scheduleId = `sch_${Date.now()}a`

    await publishScheduleCreated({ childId, knowledgePoint: null, scheduleId })
    // 等消费进程真的处理完：用一个后续事件做「栅栏」，避免只是还没轮到
    await publishDomainEvent('account.child-profile-created.v1', { childId, gradeLevel: 'GRADE_6' })
    await new Promise((resolve) => setTimeout(resolve, 800))

    const result = await getInsights(token, childId)
    expect(result.status).toBe(200)
    expect(result.body.items).toHaveLength(0)
  })

  it('S30 无知识点的举一反三作答：落样本但不动掌握度', async () => {
    const token = await makeAccount('s30nokp')
    const childId = await makeChild(token)
    const attemptId = `att_${Date.now()}nokp`

    await publishAttemptCompleted({ childId, knowledgePoint: null, attemptId, correct: false })
    // 用后续事件当栅栏：确认消费进程已经处理完这条作答
    await publishDomainEvent('account.child-profile-created.v1', { childId, gradeLevel: 'GRADE_7' })
    await new Promise((resolve) => setTimeout(resolve, 800))

    const sample = await insightDb.masterySample.findUnique({ where: { id: attemptId } })
    expect(sample).not.toBeNull()
    expect(sample.knowledgePointId).toBeNull()

    const mastery = await insightDb.knowledgePointMastery.findMany({ where: { childId } })
    expect(mastery).toHaveLength(0)

    const result = await getInsights(token, childId)
    expect(result.status).toBe(200)
    expect(result.body.items).toHaveLength(0)
  })

  it('AC-060 3 次起分档：2 对 1 错是正在巩固，正确率 2/3、样本数 3', async () => {
    const token = await makeAccount('s7grade')
    const childId = await makeChild(token)
    const kp = makeKnowledgePoint('整式加减')
    const scheduleId = `sch_${Date.now()}b`

    await publishScheduleCreated({ childId, knowledgePoint: kp, scheduleId })
    await publishAttemptCompleted({ childId, knowledgePoint: kp, scheduleId, correct: true })
    await publishAttemptCompleted({ childId, knowledgePoint: kp, scheduleId, correct: true })
    await publishAttemptCompleted({ childId, knowledgePoint: kp, scheduleId, correct: false })

    const row = await waitForMastery(childId, kp.knowledgePointId, (item) => item.sampleCount === 3)
    expect(row.level).toBe('CONSOLIDATING')
    expect(row.recentAccuracy).toBeCloseTo(2 / 3, 6)
    expect(row.sampleCount).toBe(3)

    const result = await getInsights(token, childId)
    const view = rowOf(result.body, kp.knowledgePointId)
    expect(view.level).toBe('CONSOLIDATING')
    expect(view.recentAccuracy).toBeCloseTo(2 / 3, 6)
  })

  it('AC-060 只取最近 5 次：先连错 3 次、后连对 5 次是表现稳定', async () => {
    const token = await makeAccount('s7window')
    const childId = await makeChild(token)
    const kp = makeKnowledgePoint('三角形内角和')
    const scheduleId = `sch_${Date.now()}c`
    const base = Date.parse('2026-10-20T02:00:00Z')

    await publishScheduleCreated({ childId, knowledgePoint: kp, scheduleId })
    const pattern = [false, false, false, true, true, true, true, true]
    for (const [index, correct] of pattern.entries()) {
      await publishAttemptCompleted({
        childId,
        knowledgePoint: kp,
        scheduleId,
        correct,
        attemptedAt: new Date(base + index * 60_000).toISOString(),
      })
    }

    // 8 条事件都处理完再断言：窗口只展示最近 5 条，用 sampleCount 当信号会在中间态翻车
    await waitFor(
      async () => (await insightDb.masterySample.count({ where: { childId, scheduleId } })) === 8,
      { label: '8 条样本落库' },
    )
    const row = await waitForMastery(childId, kp.knowledgePointId, (item) => item.level === 'STABLE')
    expect(row.sampleCount).toBe(5)
    expect(row.recentAccuracy).toBeCloseTo(1, 6)
  })

  it('AC-062 用过提示的作答落样本但不进分档：状态与样本数都不受影响', async () => {
    const token = await makeAccount('s7hint')
    const childId = await makeChild(token)
    const kp = makeKnowledgePoint('去括号')
    const scheduleId = `sch_${Date.now()}d`

    await publishScheduleCreated({ childId, knowledgePoint: kp, scheduleId })
    for (let index = 0; index < 3; index += 1) {
      await publishAttemptCompleted({ childId, knowledgePoint: kp, scheduleId, correct: true })
    }
    const before = await waitForMastery(childId, kp.knowledgePointId, (item) => item.sampleCount === 3)
    expect(before.level).toBe('STABLE')

    // 一次用过提示的答错：样本要留（周报要数用了几次提示），但不能把状态打下来
    const hintAttemptId = `att_hint_${Date.now()}`
    await publishAttemptCompleted({
      childId,
      knowledgePoint: kp,
      scheduleId,
      attemptId: hintAttemptId,
      correct: false,
      hintUsed: true,
    })
    const sample = await waitForSampleState(hintAttemptId, 'ACTIVE')
    expect(sample.hintUsed).toBe(true)
    expect(sample.correct).toBe(false)

    // 栅栏：再发一个有效样本，等它被处理后确认分档没被提示样本影响
    await publishAttemptCompleted({ childId, knowledgePoint: kp, scheduleId, correct: true })
    const after = await waitForMastery(childId, kp.knowledgePointId, (item) => item.sampleCount === 4)
    expect(after.level).toBe('STABLE')
    expect(after.recentAccuracy).toBeCloseTo(1, 6)
  })

  it('AC-024 判定更正撤销样本并重算；迟到的 completed 事件不复活作废样本', async () => {
    const token = await makeAccount('s7corr')
    const childId = await makeChild(token)
    const kp = makeKnowledgePoint('分式化简')
    const scheduleId = `sch_${Date.now()}e`
    const mistakeId = `mst_${Date.now()}e`
    const attemptId = `att_corr_${Date.now()}`

    await publishScheduleCreated({ childId, knowledgePoint: kp, scheduleId, mistakeId })
    await publishAttemptCompleted({
      childId,
      knowledgePoint: kp,
      scheduleId,
      mistakeId,
      attemptId,
      correct: true,
    })
    await publishAttemptCompleted({ childId, knowledgePoint: kp, scheduleId, mistakeId, correct: false })
    await publishAttemptCompleted({ childId, knowledgePoint: kp, scheduleId, mistakeId, correct: false })

    const before = await waitForMastery(childId, kp.knowledgePointId, (item) => item.sampleCount === 3)
    expect(before.level).toBe('NEEDS_IMPROVEMENT')

    // 那次「答对」被判定更正 → 样本作废，只剩 2 条有效 → 回到数据不足
    await publishDomainEvent('review.review-attempt-invalidated.v1', {
      attemptId,
      scheduleId,
      childId,
      mistakeId,
      knowledgePoint: kp,
      reason: 'CORRECTED',
    })
    const after = await waitForMastery(childId, kp.knowledgePointId, (item) => item.sampleCount === 2)
    expect(after.level).toBe('INSUFFICIENT_DATA')
    expect('recentAccuracy' in after).toBe(true) // Prisma 行里是 null，DTO 层才隐藏
    expect(after.recentAccuracy).toBeNull()
    expect((await insightDb.masterySample.findUnique({ where: { id: attemptId } }))?.state).toBe(
      'INVALIDATED',
    )

    // 乱序：同一次作答的 completed 事件迟到重放，不能把作废样本翻回 ACTIVE
    await publishAttemptCompleted({
      childId,
      knowledgePoint: kp,
      scheduleId,
      mistakeId,
      attemptId,
      correct: true,
    })
    await new Promise((resolve) => setTimeout(resolve, 800))
    const replay = await insightDb.masterySample.findUnique({ where: { id: attemptId } })
    expect(replay?.state).toBe('INVALIDATED')
    const stillTwo = await insightDb.knowledgePointMastery.findUnique({
      where: { childId_knowledgePointId: { childId, knowledgePointId: kp.knowledgePointId } },
    })
    expect(stillTwo?.sampleCount).toBe(2)
  })

  it('AC-053 终点：调度取消（改判移出）后该调度全部样本作废并重算', async () => {
    const token = await makeAccount('s7cancel')
    const childId = await makeChild(token)
    const kp = makeKnowledgePoint('一元一次方程')
    const scheduleId = `sch_${Date.now()}f`
    const mistakeId = `mst_${Date.now()}f`

    await publishScheduleCreated({ childId, knowledgePoint: kp, scheduleId, mistakeId })
    for (let index = 0; index < 3; index += 1) {
      await publishAttemptCompleted({ childId, knowledgePoint: kp, scheduleId, mistakeId, correct: true })
    }
    expect(
      (await waitForMastery(childId, kp.knowledgePointId, (item) => item.sampleCount === 3)).level,
    ).toBe('STABLE')

    await publishDomainEvent('review.review-schedule-cancelled.v1', {
      scheduleId,
      childId,
      mistakeId,
      reason: 'MISTAKE_REMOVED_BY_OVERTURNING',
      version: 2,
    })
    const after = await waitForMastery(childId, kp.knowledgePointId, (item) => item.sampleCount === 0)
    expect(after.level).toBe('INSUFFICIENT_DATA')
    expect(after.recentAccuracy).toBeNull()

    const samples = await insightDb.masterySample.findMany({ where: { childId, scheduleId } })
    expect(samples).toHaveLength(3)
    expect(samples.every((sample) => sample.state === 'INVALIDATED')).toBe(true)
  })

  it('拍板 #6 申诉暂停剔除该错题样本、恢复后再计入', async () => {
    const token = await makeAccount('s7suspend')
    const childId = await makeChild(token)
    const kp = makeKnowledgePoint('多边形的面积')
    const scheduleId = `sch_${Date.now()}g`
    const mistakeId = `mst_${Date.now()}g`

    await publishScheduleCreated({ childId, knowledgePoint: kp, scheduleId, mistakeId })
    for (let index = 0; index < 3; index += 1) {
      await publishAttemptCompleted({ childId, knowledgePoint: kp, scheduleId, mistakeId, correct: true })
    }
    await waitForMastery(childId, kp.knowledgePointId, (item) => item.sampleCount === 3)

    await publishDomainEvent('mistake.mistake-source-eligibility-changed.v1', {
      mistakeId,
      childId,
      sourceRef: { type: 'GRADING_REPORT', reportId: 'r1', frameId: 'f1', revision: 3 },
      state: 'SUSPENDED',
      mistakeEligibility: 'SUSPENDED',
      version: 3,
    })
    const suspended = await waitForMastery(childId, kp.knowledgePointId, (item) => item.sampleCount === 0)
    expect(suspended.level).toBe('INSUFFICIENT_DATA')

    await publishDomainEvent('mistake.mistake-source-eligibility-changed.v1', {
      mistakeId,
      childId,
      sourceRef: { type: 'GRADING_REPORT', reportId: 'r1', frameId: 'f1', revision: 4 },
      state: 'ACTIVE',
      mistakeEligibility: 'ACTIVE',
      version: 4,
    })
    const restored = await waitForMastery(childId, kp.knowledgePointId, (item) => item.sampleCount === 3)
    expect(restored.level).toBe('STABLE')
  })

  it('AC-023 收录不产生学情样本：错题再多也还是数据不足，只在收录数上作线索', async () => {
    const token = await makeAccount('s7count')
    const childId = await makeChild(token)
    const kp = makeKnowledgePoint('圆的周长')
    const mistakeId = `mst_${Date.now()}h`

    // 只收录、没有复习作答。注意这条会真的被 review 服务消费并建调度，
    // 所以投影会出现——但「拍板 #7」要求的是：错题数量不产生掌握度样本。
    await publishDomainEvent('mistake.mistake-collected.v1', {
      mistakeId,
      childId,
      subject: 'MATH',
      knowledgePoint: kp,
      sourceRef: { type: 'GRADING_REPORT', reportId: 'r1', frameId: 'f1', revision: 1 },
      collectedAt: new Date().toISOString(),
      version: 1,
    })
    const row = await waitForMastery(childId, kp.knowledgePointId, () => true)
    expect(row.sampleCount).toBe(0)
    expect(row.level).toBe('INSUFFICIENT_DATA')
    expect(row.recentAccuracy).toBeNull()

    const view = rowOf((await getInsights(token, childId)).body, kp.knowledgePointId)
    expect(view.collectedMistakeCount).toBe(1)
    // 数据不足时不带正确率字段：错题多也不能变成百分比
    expect('recentAccuracy' in view).toBe(false)

    // 改判移出：错题不再在册 → 线索归零，分档仍是数据不足
    await publishDomainEvent('mistake.mistake-removed-by-overturning.v1', {
      mistakeId,
      childId,
      sourceRef: { type: 'GRADING_REPORT', reportId: 'r1', frameId: 'f1', revision: 2 },
      reason: 'OVERTURNED',
      version: 2,
    })
    const deadline = Date.now() + 20_000
    let afterRemoval = null
    while (Date.now() < deadline) {
      afterRemoval = rowOf((await getInsights(token, childId)).body, kp.knowledgePointId)
      if (afterRemoval.collectedMistakeCount === 0) break
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
    expect(afterRemoval.collectedMistakeCount).toBe(0)
    expect(afterRemoval.level).toBe('INSUFFICIENT_DATA')
  })

  it('AC-063 只更新 payload 的主要知识点：其他知识点不被这次作答带着更新', async () => {
    const token = await makeAccount('s7main')
    const childId = await makeChild(token)
    const main = makeKnowledgePoint('整式的加减')
    const other = makeKnowledgePoint('整式的乘除')
    const scheduleId = `sch_${Date.now()}i`

    await publishScheduleCreated({ childId, knowledgePoint: other, scheduleId })
    await waitForMastery(childId, other.knowledgePointId, () => true)

    for (let index = 0; index < 3; index += 1) {
      await publishAttemptCompleted({ childId, knowledgePoint: main, scheduleId, correct: true })
    }
    const mainRow = await waitForMastery(childId, main.knowledgePointId, (item) => item.sampleCount === 3)
    expect(mainRow.level).toBe('STABLE')

    // 另一个知识点一条样本都没有 → 仍是数据不足
    const otherRow = await insightDb.knowledgePointMastery.findUnique({
      where: { childId_knowledgePointId: { childId, knowledgePointId: other.knowledgePointId } },
    })
    expect(otherRow?.sampleCount).toBe(0)
    expect(otherRow?.level).toBe('INSUFFICIENT_DATA')
  })

  it('AC-008 多孩与跨账号隔离：别人家的孩子读不到（403）', async () => {
    const ownerToken = await makeAccount('s7own')
    const childId = await makeChild(ownerToken)
    const kp = makeKnowledgePoint('分数的加减')
    await publishScheduleCreated({ childId, knowledgePoint: kp })
    await waitForMastery(childId, kp.knowledgePointId, () => true)

    const mine = await getInsights(ownerToken, childId)
    expect(mine.status).toBe(200)
    expect(mine.body.items).toHaveLength(1)

    const strangerToken = await makeAccount('s7stranger')
    const stranger = await getInsights(strangerToken, childId)
    expect(stranger.status).toBe(403)
  })

  it('学科过滤与非法参数：subject 只接受已知学科，非法值 400', async () => {
    const token = await makeAccount('s7subject')
    const childId = await makeChild(token)
    const math = makeKnowledgePoint('整式加减', { subject: 'MATH' })
    const chinese = makeKnowledgePoint('古诗默写', {
      subject: 'CHINESE',
      category: '积累与运用',
      topic: '古诗文',
      path: 'CHINESE/积累与运用/古诗文/古诗默写',
    })

    await publishScheduleCreated({ childId, knowledgePoint: math })
    await publishScheduleCreated({ childId, knowledgePoint: chinese })
    await waitForMastery(childId, math.knowledgePointId, () => true)
    await waitForMastery(childId, chinese.knowledgePointId, () => true)

    const mathOnly = await getInsights(token, childId, 'MATH')
    expect(mathOnly.status).toBe(200)
    expect(mathOnly.body.items).toHaveLength(1)
    expect(mathOnly.body.items[0].subject).toBe('MATH')

    const invalid = await getInsights(token, childId, 'PHYSICS')
    expect(invalid.status).toBe(400)
    expect(invalid.body.type).toBe('INSIGHT_SUBJECT_INVALID')
  })

  it('重复投递幂等：同一事件重放不重复计数、不改变分档', async () => {
    const token = await makeAccount('s7idem')
    const childId = await makeChild(token)
    const kp = makeKnowledgePoint('平行线的性质')
    const scheduleId = `sch_${Date.now()}j`
    const attemptId = `att_idem_${Date.now()}`

    await publishScheduleCreated({ childId, knowledgePoint: kp, scheduleId })
    for (let index = 0; index < 3; index += 1) {
      await publishAttemptCompleted({
        childId,
        knowledgePoint: kp,
        scheduleId,
        attemptId: `${attemptId}_${index}`,
        correct: true,
      })
    }
    await waitForMastery(childId, kp.knowledgePointId, (item) => item.sampleCount === 3)

    // 同 attemptId 重放三次：样本表只会有一行，分档不变
    const replayId = `${attemptId}_replay`
    for (let index = 0; index < 3; index += 1) {
      await publishAttemptCompleted({
        childId,
        knowledgePoint: kp,
        scheduleId,
        attemptId: replayId,
        correct: true,
      })
    }
    const after = await waitForMastery(childId, kp.knowledgePointId, (item) => item.sampleCount === 4)
    expect(after.level).toBe('STABLE')
    const rows = await insightDb.masterySample.findMany({ where: { childId, scheduleId } })
    expect(rows).toHaveLength(4)
  })

  it('事件乱序：分档按作答时间取最近 5 次，不受到达顺序影响', async () => {
    const token = await makeAccount('s7order')
    const childId = await makeChild(token)
    const kp = makeKnowledgePoint('一次函数的图象')
    const scheduleId = `sch_${Date.now()}o`
    await publishScheduleCreated({ childId, knowledgePoint: kp, scheduleId })

    // 六次作答：只有最早那次（T1）答对，其余全错。
    // 到货顺序刻意打乱成 T3,T6,T1,T5,T2,T4——这样「按到达取前 5 条」会包含 T1（1/5），
    // 而「按作答时间取最近 5 条」会排除 T1（0/5）。两种口径结论不同，才能验出口径。
    const base = Date.parse('2026-10-29T02:00:00Z')
    const attempts = [
      { id: 'T1', correct: true, minute: 1 },
      { id: 'T2', correct: false, minute: 2 },
      { id: 'T3', correct: false, minute: 3 },
      { id: 'T4', correct: false, minute: 4 },
      { id: 'T5', correct: false, minute: 5 },
      { id: 'T6', correct: false, minute: 6 },
    ]
    const arrival = ['T3', 'T6', 'T1', 'T5', 'T2', 'T4']
    for (const label of arrival) {
      const attempt = attempts.find((item) => item.id === label)
      await publishAttemptCompleted({
        childId,
        knowledgePoint: kp,
        scheduleId,
        attemptId: `att_${childId.slice(-6)}_${label}`,
        correct: attempt.correct,
        attemptedAt: new Date(base + attempt.minute * 60_000).toISOString(),
      })
    }

    await waitFor(
      async () => (await insightDb.masterySample.count({ where: { childId, scheduleId } })) === 6,
      { label: '6 条样本落库' },
    )
    const mastery = await waitForMastery(childId, kp.knowledgePointId, (item) => item.level === 'NEEDS_IMPROVEMENT')
    // 最近 5 次是 T2..T6（全错）：正确率 0、需要加强。
    // 若按到达顺序取了 T1，就会显示 20%——这条断言正是为了钉住「按作答时间」。
    expect(mastery.recentAccuracy).toBe(0)
    expect(mastery.level).toBe('NEEDS_IMPROVEMENT')
    expect(mastery.sampleCount).toBe(5)

    const stored = await insightDb.masterySample.count({ where: { childId, scheduleId } })
    // 存储不裁剪：6 条全留（窗口只影响展示口径）
    expect(stored).toBe(6)
  })

  it('未登录读不到学情：缺 Bearer 一律 401', async () => {
    const childId = '01M641ZA0KW8C5DBN9YFM6JQWK'
    const result = await request(`/children/${childId}/insights/knowledge-points`)
    expect(result.status).toBe(401)
  })
})
