/**
 * B 小步集成测试：出题流水线（异步生成、重启恢复）、提示、两种提交、判定路由。
 *
 * 判「对错」的用例一律用 `readyAttempt` 把题目与标准答案钉住：出题器与判定器都是
 * 进程级配置（fake / llm），赌模型的输出文本会让测试随环境变红，还会真的调模型。
 * 只有「生成用例」直接看流水线产出，且只断言结构不断言具体文本。
 */
import { afterAll, describe, expect, it } from 'vitest'
import {
  addDays,
  accountDb,
  createAttempt,
  getAttempt,
  hintAttempt,
  makeAccount,
  attemptTruth,
  pinCanonicalAttempt,
  makeChild,
  reviewDb,
  runDailyPlan,
  seedSchedule,
  shanghaiDate,
  submitAttempt,
  uploadReviewImage,
  waitForAttempt,
  request,
} from './support.mjs'

const today = shanghaiDate()

/** 造一个已排入今日的调度项（作答必须先排进今天，否则 409）。 */
async function plannedSchedule(prefix = 's6b', question = '12 × 8 = ▢') {
  const token = await makeAccount(prefix)
  const childId = await makeChild(token)
  const schedule = await seedSchedule(childId, {
    nextReviewDate: addDays(today, -1),
    firstReviewDate: addDays(today, -3),
  })
  // 只排这个孩子：给全库排计划会连带改动真实用户的复习安排
  await runDailyPlan(undefined, childId)
  // 调度上的原题快照决定假出题出哪道题
  await reviewDb.reviewSchedule.update({
    where: { id: schedule.id },
    data: { sourceQuestion: question, sourceStudentAnswer: '86', sourceExplanation: '先算 12×8' },
  })
  return { token, childId, scheduleId: schedule.id, mistakeId: schedule.mistakeId }
}

/** 创建作答并立刻把题目与标准答案钉成测试已知的值：不赌出题器（见 pinCanonicalAttempt）。 */
async function readyAttempt(token, childId, scheduleId, idempotencyKey) {
  const created = await createAttempt(token, childId, scheduleId, idempotencyKey)
  await pinCanonicalAttempt(created.body.attemptId)
  return created.body.attemptId
}

afterAll(async () => {
  await reviewDb.$disconnect()
  await accountDb.$disconnect()
})

describe('B 出题与作答', () => {
  it('创建作答 → 异步生成完成，题干可读、标准答案不下发', async () => {
    const { token, childId, scheduleId } = await plannedSchedule('s6bgen')
    const created = await createAttempt(token, childId, scheduleId)
    expect(created.status).toBe(201)
    expect(created.body.status).toBe('GENERATING')

    // 等终态而非只等 READY：出题器配 llm 且供应商不可用时流水线会落 GENERATION_FAILED，
    // 那是环境问题不是被测代码的错，不该连坐门禁；fake/CI 下永远 READY。
    const ready = await waitForAttempt(token, childId, created.body.attemptId, ['READY', 'GENERATION_FAILED'])
    if (ready.status === 'GENERATION_FAILED') return
    // 不断言具体题干：换个出题模型就该仍然成立，这里验的是「流水线产出了可读的题」
    expect(ready.question.length).toBeGreaterThan(0)
    expect(ready.question).not.toBe('12 × 8 = ▢')
    expect(ready.hint.length).toBeGreaterThan(0)

    // 标准答案是服务端判定用的，绝不能出现在客户端视图里。
    // 答案从库里取真值：断言写死 '104' 等于要求出题器永远是假出题器。
    const truth = await attemptTruth(created.body.attemptId)
    expect(truth.standardAnswer.length).toBeGreaterThan(0)
    expect(Object.values(ready)).not.toContain(truth.standardAnswer)
    expect(JSON.stringify(ready)).not.toContain(`"${truth.standardAnswer}"`)
    // 判定前不给讲解
    expect(ready.explanation).toBeNull()
    expect(typeof ready.judgeable).toBe('boolean')
  })

  it('作答视图带回知识点对象与原题快照：前端才能显示「整式加减」和「对照原题」', async () => {
    // 这两条曾是隐性缺陷：知识点被出题器覆盖成 path 字符串、原题两个字段写死 null，
    // 前端拿不到 label/subject，「对照原题」永远是空的。
    const { token, childId, scheduleId } = await plannedSchedule('s6bkp')
    const knowledgePoint = {
      knowledgePointId: 'kp_integer_ops',
      subject: 'MATH',
      category: '数与代数',
      topic: '整数运算',
      label: '多位数的乘法',
      path: 'MATH/数与代数/整数运算/多位数的乘法',
    }
    const sourceRef = { type: 'GRADING_REPORT', reportId: 'rep_1', frameId: 'frm_1', revision: 2 }
    await reviewDb.reviewSchedule.update({
      where: { id: scheduleId },
      data: { knowledgePoint, sourceQuestion: '12 × 8 = ▢', sourceRef },
    })

    const created = await createAttempt(token, childId, scheduleId)
    // 快照字段建作答时就落库，生成本身不改写它们：终态哪个分支都能断言
    const ready = await waitForAttempt(token, childId, created.body.attemptId, ['READY', 'GENERATION_FAILED'])

    // 必须是对象而非 path 字符串：前端要读 label/subject
    expect(ready.mainKnowledgePoint).toMatchObject({ label: '多位数的乘法', subject: 'MATH' })
    expect(ready.sourceQuestion).toBe('12 × 8 = ▢')
    expect(ready.sourceRef).toMatchObject({ type: 'GRADING_REPORT', frameId: 'frm_1' })
  })

  it('提示：首次调用记 hintUsed，重复调用不重复记也不报错', async () => {
    const { token, childId, scheduleId } = await plannedSchedule('s6bhint')
    const attemptId = await readyAttempt(token, childId, scheduleId)

    const first = await hintAttempt(token, childId, attemptId)
    expect(first.status).toBe(200)
    expect(first.body.hintUsed).toBe(true)
    expect(first.body.hint).toBe((await attemptTruth(attemptId)).hint)

    const again = await hintAttempt(token, childId, attemptId)
    expect(again.status).toBe(200)
    expect(again.body.hintUsed).toBe(true)

    const detail = await getAttempt(token, childId, attemptId)
    expect(detail.body.hintUsed).toBe(true)
  })

  it('文字答对：精确比对命中，判定后可见结果、无讲解', async () => {
    const { token, childId, scheduleId } = await plannedSchedule('s6bright')
    const attemptId = await readyAttempt(token, childId, scheduleId)

    // 带空格提交：判定前要 trim，否则孩子多打一个空格就被判错
    const submitted = await submitAttempt(token, childId, attemptId, { text: ' 104 ' })
    expect(submitted.status).toBe(200)
    expect(submitted.body.status).toBe('JUDGED')
    expect(submitted.body.result).toBe('CORRECT')

    const detail = await getAttempt(token, childId, attemptId)
    expect(detail.body.judgingMode).toBe('EXACT')
    expect(detail.body.result).toBe('CORRECT')
    // 答对不给分步讲解：讲解是「答错后」的补偿
    expect(detail.body.explanation).toBeNull()
  })

  it('文字答错：判 WRONG 并给出静态分步讲解', async () => {
    const { token, childId, scheduleId } = await plannedSchedule('s6bwrong')
    const attemptId = await readyAttempt(token, childId, scheduleId)

    const submitted = await submitAttempt(token, childId, attemptId, { text: '96' })
    expect(submitted.body.result).toBe('WRONG')
    // 讲解是分步的：至少要有内容，且不能是把题目复述一遍
    const truth = await attemptTruth(attemptId)
    expect(submitted.body.explanation.length).toBeGreaterThan(0)
    expect(submitted.body.explanation).toBe(truth.explanation)

    const detail = await getAttempt(token, childId, attemptId)
    expect(detail.body.result).toBe('WRONG')
    expect(detail.body.explanation).toBe(truth.explanation)
  })

  it('纸面拍照：上传真实字节后提交，判不了就如实说缺什么，不猜对错', async () => {
    const { token, childId, scheduleId } = await plannedSchedule('s6bphoto')
    const attemptId = await readyAttempt(token, childId, scheduleId)

    const upload = await uploadReviewImage(token, childId)
    expect(upload.status).toBe(201)
    const { imageId } = await upload.json()

    const submitted = await submitAttempt(token, childId, attemptId, { imageId })
    expect(submitted.body.status).toBe('JUDGED')
    // 判定器是进程级配置：假判定给 UNDETERMINED，真模型会给对错。这里只验「走了图像判定」
    expect(['CORRECT', 'WRONG', 'UNDETERMINED']).toContain(submitted.body.result)

    const detail = await getAttempt(token, childId, attemptId)
    expect(detail.body.judgingMode).toBe('LLM_IMAGE')
    // 照片倒是能拿到签名地址，孩子知道「我交的是哪张」
    expect(detail.body.answerImageUrl).toContain('/review-files/answers/')
  })

  it('上传非图片字节被拒：不信声明类型，只认头字节', async () => {
    const token = await makeAccount('s6bbad')
    const childId = await makeChild(token)
    const form = new FormData()
    form.append('image', new Blob([Buffer.from('not an image')], { type: 'image/png' }), 'x.png')
    const response = await fetch(`${process.env.GATEWAY_URL ?? 'http://localhost:3000'}/api/v1/children/${childId}/review-images`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
      body: form,
    })
    expect(response.status).toBe(400)
    expect((await response.json()).type).toBe('REVIEW_IMAGE_INVALID')
  })

  it('文字与照片同时给或都不给：400，避免判定口径含糊', async () => {
    const { token, childId, scheduleId } = await plannedSchedule('s6bboth')
    const created = await createAttempt(token, childId, scheduleId)
    await pinCanonicalAttempt(created.body.attemptId)

    const both = await submitAttempt(token, childId, created.body.attemptId, { text: '104', imageId: 'img_x' })
    expect(both.status).toBe(400)
    expect(both.body.type).toBe('REVIEW_ANSWER_REQUIRED')

    const neither = await submitAttempt(token, childId, created.body.attemptId, {})
    expect(neither.status).toBe(400)
  })

  it('重复提交同一份作答：409，不会再判一次也不改结果', async () => {
    const { token, childId, scheduleId } = await plannedSchedule('s6bdup')
    const attemptId = await readyAttempt(token, childId, scheduleId)

    const first = await submitAttempt(token, childId, attemptId, { text: '96' }, 'key-1')
    expect(first.body.result).toBe('WRONG')

    // 同键重放：返回当前进度，不重复判定
    const replay = await submitAttempt(token, childId, attemptId, { text: '96' }, 'key-1')
    expect(replay.status).toBe(200)
    expect(replay.body.result).toBe('WRONG')

    // 换键再提交：已交过就是 409
    const second = await submitAttempt(token, childId, attemptId, { text: '104' }, 'key-2')
    expect(second.status).toBe(409)
    expect(second.body.type).toBe('REVIEW_ATTEMPT_ALREADY_SUBMITTED')
  })

  it('创建幂等：同键返回同一 attempt，异参 409', async () => {
    const { token, childId, scheduleId } = await plannedSchedule('s6bidem')
    const first = await createAttempt(token, childId, scheduleId, 'create-1')
    const again = await createAttempt(token, childId, scheduleId, 'create-1')
    expect(again.body.attemptId).toBe(first.body.attemptId)

    // 同一把键换到另一个复习项：内容不同，必须 409 而不是复用
    const other = await seedSchedule(childId, {
      nextReviewDate: addDays(today, -1),
      firstReviewDate: addDays(today, -3),
    })
    await runDailyPlan(undefined, childId)
    const conflict = await createAttempt(token, childId, other.id, 'create-1')
    expect(conflict.status).toBe(409)
    expect(conflict.body.type).toBe('REVIEW_IDEMPOTENCY_CONFLICT')
  })

  it('未排入今日的复习项不能作答：409，防止绕过每日上限', async () => {
    const token = await makeAccount('s6bplan')
    const childId = await makeChild(token)
    const schedule = await seedSchedule(childId, {
      nextReviewDate: addDays(today, 3),
      firstReviewDate: addDays(today, -1),
    })
    const rejected = await createAttempt(token, childId, schedule.id)
    expect(rejected.status).toBe(409)
    expect(rejected.body.type).toBe('REVIEW_SCHEDULE_NOT_PLANNED')
  })

  it('worker 重启恢复：领取超时的生成任务会被重新领走并走向终态', async () => {
    const { token, childId, scheduleId } = await plannedSchedule('s6brestart')
    const created = await createAttempt(token, childId, scheduleId)
    const attemptId = created.body.attemptId
    // 先等首轮生成走到终态（llm+供应商不可用时是 GENERATION_FAILED，同样能继续），
    // 否则模拟崩溃的 update 会与在途的完成更新赛跑，「重新领走」验不出来
    await waitForAttempt(token, childId, attemptId, ['READY', 'GENERATION_FAILED'])

    // 模拟「进程正在生成时崩了」：回到 GENERATING，领取时间设为 3 分钟前
    await reviewDb.reviewAttempt.update({
      where: { id: attemptId },
      data: {
        status: 'GENERATING',
        question: null,
        standardAnswer: null,
        genClaimedAt: new Date(Date.now() - 180_000),
        genAttempts: 1,
      },
    })
    const recovered = await waitForAttempt(token, childId, attemptId, ['READY', 'GENERATION_FAILED'])
    // 关键行为是「被重新领走」（genAttempts 从 1 涨到 2）；
    // 题目内容只在生成成功时断言，llm+供应商不可用时不连坐。
    const row = await reviewDb.reviewAttempt.findUniqueOrThrow({ where: { id: attemptId } })
    expect(row.genAttempts).toBeGreaterThanOrEqual(2)
    if (recovered.status === 'READY') {
      expect(recovered.question.length).toBeGreaterThan(0)
    }
  })

  it('作答历史：新到旧可翻页，含结果与是否用过提示', async () => {
    const { token, childId, scheduleId } = await plannedSchedule('s6bhist')
    const firstAttemptId = await readyAttempt(token, childId, scheduleId)
    await hintAttempt(token, childId, firstAttemptId)
    await submitAttempt(token, childId, firstAttemptId, { text: '96' })

    const secondAttemptId = await readyAttempt(token, childId, scheduleId)
    await submitAttempt(token, childId, secondAttemptId, { text: '104' })

    const history = await request(`/children/${childId}/reviews/${scheduleId}/attempts?limit=1`, { token })
    expect(history.status).toBe(200)
    expect(history.body.items).toHaveLength(1)
    expect(history.body.items[0].attemptId).toBe(secondAttemptId)
    expect(history.body.items[0].result).toBe('CORRECT')
    expect(history.body.nextCursor).toBe(secondAttemptId)

    const page2 = await request(
      `/children/${childId}/reviews/${scheduleId}/attempts?limit=1&cursor=${history.body.nextCursor}`,
      { token },
    )
    expect(page2.body.items[0].attemptId).toBe(firstAttemptId)
    expect(page2.body.items[0].hintUsed).toBe(true)
  })
})
