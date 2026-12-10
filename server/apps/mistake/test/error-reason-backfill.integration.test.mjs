/**
 * 存量错题补错因：按来源回查批改侧，只在版本一致时补，游标越过补不了的题，重复执行安全。
 */
import { expect, it } from 'vitest'
import {
  collectWithKnowledgePoint,
  createCollection,
  db,
  kickIndex,
  makeAccount,
  makeChild,
  mistakeDb,
  mistakeUrl,
  reportSource,
  seedGradingPageFile,
  seedGradingReport,
  uploadMistakePhoto,
  waitForCollection,
} from './support.mjs'

/** 运维接口只认内部令牌，测试里直连错题服务，不走网关。 */
async function backfill(body, token = process.env.INTERNAL_TOKEN ?? 'dev-internal-change-me') {
  const response = await fetch(`${mistakeUrl}/internal/mistakes/error-reason-backfill`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { 'x-internal-token': token } : {}) },
    body: JSON.stringify(body),
  })
  return { status: response.status, body: await response.json() }
}

/** 轮询到条件成立：索引 worker 每 3 秒扫一批，断言终态前必须等。 */
async function waitFor(check, description, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await check()) {
      return
    }
    await new Promise((resolve) => setTimeout(resolve, 300))
  }
  throw new Error(`等待超时：${description}`)
}

/** 收录一题后把错因抹掉：模拟上线前就存在的存量错题。 */
async function collectThenForget(token, childId, frames) {
  const seed = await seedGradingReport(childId, frames)
  const created = await createCollection(
    token,
    childId,
    seed.frameIds.map((frameId) => reportSource(seed.reportId, frameId)),
  )
  const finished = await waitForCollection(token, childId, created.body.collectionId)
  expect(finished.items.every((item) => item.status === 'COLLECTED')).toBe(true)
  await forgetErrorReason(childId)
  return { seed, mistakeIds: finished.items.map((item) => item.mistakeId) }
}

async function forgetErrorReason(childId) {
  await mistakeDb.mistakeEntry.updateMany({ where: { childId }, data: { errorReason: null } })
}

/** 拍题来源没有批改证据：回填只能转 AI 推断，没有作答的排不了，正好用来在候选集前面挡路。 */
async function collectPhoto(token, childId, question, clientItemId, studentAnswer = null) {
  const photo = await uploadMistakePhoto(token, childId)
  expect(photo.status).toBe(201)
  const created = await createCollection(token, childId, [
    {
      clientItemId,
      source: {
        type: 'DIRECT_PHOTO',
        photoId: photo.body.photoId,
        confirmed: { question, studentAnswer },
      },
    },
  ])
  const finished = await waitForCollection(token, childId, created.body.collectionId)
  expect(finished.items[0].status).toBe('COLLECTED')
  return finished.items[0].mistakeId
}

function activeChunksOf(mistakeId) {
  return mistakeDb.mistakeChunk.findMany({
    where: { mistakeId, isActive: true },
    orderBy: { chunkIndex: 'asc' },
  })
}

it('整框收录的存量错题回查补上整题错因，解题思路原样保留', async () => {
  const token = await makeAccount('backfill-whole')
  const childId = await makeChild(token)
  const { mistakeIds } = await collectThenForget(token, childId, [
    { result: 'WRONG', question: '12 × 8 = ▢', studentAnswer: '86', errorReason: '进位加错了' },
  ])

  const result = await backfill({ childId })
  expect(result.status).toBe(200)
  expect(result.body).toMatchObject({ scanned: 1, filled: 1, nextCursor: null, scheduledForInference: 0 })

  const entry = await mistakeDb.mistakeEntry.findUniqueOrThrow({ where: { id: mistakeIds[0] } })
  expect(entry.errorReason).toBe('进位加错了')
  // 错因与解题思路是两栏：补错因不动解题思路
  expect(entry.explanation).toBe('解析内容')

  // 重复执行不再把这题算进候选：已补的不覆盖。
  const again = await backfill({ childId })
  expect(again.body).toMatchObject({ scanned: 0, filled: 0, nextCursor: null })
})

it('拆收条目补自己那一小题的判定理由，并挪走当年冒充讲解的同一段话', async () => {
  const token = await makeAccount('backfill-split')
  const childId = await makeChild(token)
  await collectThenForget(token, childId, [
    {
      result: 'WRONG',
      question: '口算下列各题',
      studentAnswer: '',
      errorReason: '整题错因不该出现在小题上',
      itemRelation: 'INDEPENDENT',
      explanationItems: [
        { label: '第1题', question: '12×8', studentLine: '86', verdict: 'WRONG', detail: '应为 96' },
        { label: '第2题', question: '405×67', studentLine: '26335', verdict: 'WRONG', detail: '应为 27135' },
      ],
    },
  ])
  // 上线前的拆收条目把小题 detail 存在 explanation 里，详情页拿它当「解题思路」显示。
  await mistakeDb.mistakeEntry.updateMany({ where: { childId, question: '12×8' }, data: { explanation: '应为 96' } })
  await mistakeDb.mistakeEntry.updateMany({ where: { childId, question: '405×67' }, data: { explanation: '应为 27135' } })

  const result = await backfill({ childId })
  expect(result.body).toMatchObject({ scanned: 2, filled: 2 })

  const entries = await mistakeDb.mistakeEntry.findMany({ where: { childId }, orderBy: { collectedAt: 'asc' } })
  expect(entries.map((entry) => entry.errorReason).sort()).toEqual(['应为 27135', '应为 96'])
  // 只填不挪的话，同一段话会在「这一步哪里错了」和「解题思路」各显示一遍
  expect(entries.map((entry) => entry.explanation)).toEqual(['', ''])
})

it('来源版本与批改侧不一致时不补：改判/调框后的结论不属于当时那次作答', async () => {
  const token = await makeAccount('backfill-revision')
  const childId = await makeChild(token)
  const { seed } = await collectThenForget(token, childId, [
    { result: 'WRONG', question: '3/4 + 1/4 = ▢', studentAnswer: '1/2', errorReason: '通分错了' },
  ])
  // 批改侧版本前进：来源记录还停在旧版本，两边已经不是同一次判定。
  await db.questionFrame.update({ where: { id: seed.frameIds[0] }, data: { revision: 2 } })

  const result = await backfill({ childId })
  expect(result.body).toMatchObject({ scanned: 1, filled: 0, nextCursor: null })
  expect(result.body.skipped.revisionMismatch).toBe(1)

  const entries = await mistakeDb.mistakeEntry.findMany({ where: { childId } })
  expect(entries[0].errorReason).toBeNull()
})

it('批改侧暂时查不到的题只跳过，来源恢复后重跑还能补上', async () => {
  // 账号名上限 32 字符：前缀要短，后面还拼着 12 位随机串。
  const token = await makeAccount('bf-unavailable')
  const childId = await makeChild(token)
  const { seed } = await collectThenForget(token, childId, [
    { result: 'WRONG', question: '12 × 8 = ▢', studentAnswer: '86', errorReason: '进位加错了' },
  ])
  const source = await mistakeDb.mistakeSource.findFirstOrThrow({
    where: { childId, sourceType: 'GRADING_REPORT' },
  })
  // 来源指向一份批改侧查不到的报告：对回填来说等同上游不可用。
  await mistakeDb.mistakeSource.update({ where: { id: source.id }, data: { reportId: 'rpt_not_there' } })

  const missed = await backfill({ childId })
  expect(missed.body).toMatchObject({ scanned: 1, filled: 0, nextCursor: null })
  expect(missed.body.skipped.sourceUnavailable).toBe(1)

  await mistakeDb.mistakeSource.update({ where: { id: source.id }, data: { reportId: seed.reportId } })
  const recovered = await backfill({ childId })
  expect(recovered.body).toMatchObject({ scanned: 1, filled: 1 })
})

it('同题有多个来源时，取最早那条有效来源：条目上的作答来自它', async () => {
  const token = await makeAccount('bf-multi-source')
  const childId = await makeChild(token)
  const question = '12 × 8 = ▢'
  // 第一次收录建了这条错题；第二次拍同题只追加来源，题干和作答仍是第一次的。
  const first = await collectThenForget(token, childId, [
    { result: 'WRONG', question, studentAnswer: '86', errorReason: '第一次作答的错因' },
  ])
  const secondSeed = await seedGradingReport(childId, [
    { result: 'WRONG', question, studentAnswer: '96', errorReason: '第二次作答的错因' },
  ])
  const second = await createCollection(token, childId, [reportSource(secondSeed.reportId, secondSeed.frameIds[0])])
  const secondFinished = await waitForCollection(token, childId, second.body.collectionId)
  expect(secondFinished.items[0]).toMatchObject({ status: 'DUPLICATE', mistakeId: first.mistakeIds[0] })
  const mistakeId = first.mistakeIds[0]

  await backfill({ childId })
  expect((await mistakeDb.mistakeEntry.findUniqueOrThrow({ where: { id: mistakeId } })).errorReason).toBe(
    '第一次作答的错因',
  )

  // 最早那条来源被撤销后不再是有效证据，改认剩下那条有效的。
  await mistakeDb.mistakeSource.updateMany({
    where: { childId, reportId: first.seed.reportId },
    data: { eligibility: 'REVOKED' },
  })
  await forgetErrorReason(childId)
  await backfill({ childId })
  expect((await mistakeDb.mistakeEntry.findUniqueOrThrow({ where: { id: mistakeId } })).errorReason).toBe(
    '第二次作答的错因',
  )
})

it('拍题来源安排推断、批改来源补错因，游标分批把两类都处理完', async () => {
  const token = await makeAccount('backfill-cursor')
  const childId = await makeChild(token)
  // 两条拍题都没有作答：推断也排不了，正好当「补不了的题」挡在第一页前面。
  await collectPhoto(token, childId, '15 × 4 = ▢', 'photo-block-1')
  await collectPhoto(token, childId, '25 × 4 = ▢', 'photo-block-2')
  const { mistakeIds } = await collectThenForget(token, childId, [
    { result: 'WRONG', question: '12 × 8 = ▢', studentAnswer: '86', errorReason: '进位加错了' },
  ])

  // 第一页两题都补不了（拍题来源、没有作答），只记账；后面的批改来源靠游标继续扫。
  const firstPage = await backfill({ childId, limit: 2 })
  expect(firstPage.body).toMatchObject({ scanned: 2, filled: 0, scheduledForInference: 0 })
  expect(firstPage.body.skipped.noAnswer).toBe(2)
  expect(firstPage.body.nextCursor).toEqual(expect.any(String))

  const secondPage = await backfill({ childId, limit: 2, cursor: firstPage.body.nextCursor })
  expect(secondPage.body).toMatchObject({ scanned: 1, filled: 1, nextCursor: null })

  const entry = await mistakeDb.mistakeEntry.findUniqueOrThrow({ where: { id: mistakeIds[0] } })
  expect(entry.errorReason).toBe('进位加错了')
})

it('拍题来源改为安排 AI 推断：不写批改错因，也不臆造推断内容', async () => {
  const token = await makeAccount('backfill-photo')
  const childId = await makeChild(token)
  const mistakeId = await collectPhoto(token, childId, '15 × 4 = ▢', 'photo-backfill', '60')

  const result = await backfill({ childId })
  expect(result.body).toMatchObject({ scanned: 1, filled: 0, nextCursor: null, scheduledForInference: 1 })

  const entry = await mistakeDb.mistakeEntry.findUniqueOrThrow({ where: { id: mistakeId } })
  // 批改错因栏保持空：推断不许冒充批改结论
  expect(entry.errorReason).toBeNull()
  // 门禁栈的替身判不出，推断栏也为空，状态落 READY 走降级文案
  expect(entry.inferredErrorReason).toBeNull()
  expect(entry.inferredErrorStatus).toBe('READY')
})

it('回填后已建好的语义索引跟着重建，错因进得了检索', async () => {
  const token = await makeAccount('backfill-index')
  const childId = await makeChild(token)
  const { mistakeId } = await collectWithKnowledgePoint(token, childId, [
    { result: 'WRONG', question: '12 × 8 = ▢', studentAnswer: '86', errorReason: '进位加错了' },
  ])
  // 模拟上线前收录的题：先抹掉错因再重建一次索引，得到「没有错因块」的旧索引。
  await forgetErrorReason(childId)
  await kickIndex(childId)
  await waitFor(async () => {
    const job = await mistakeDb.mistakeIndexJob.findFirst({ where: { mistakeId }, orderBy: { createdAt: 'desc' } })
    const chunks = await activeChunksOf(mistakeId)
    return job?.status === 'READY' && chunks.length > 0 && !chunks.some((chunk) => chunk.text.includes('进位加错了'))
  }, '旧索引建好且不含错因')
  const before = await activeChunksOf(mistakeId)

  const result = await backfill({ childId })
  expect(result.body).toMatchObject({ filled: 1 })

  // 回填请求返回前已当场重建完成；轮询兜底只在当场重建失败时才接手，这里仍等终态以免偶发。
  await waitFor(async () => {
    const job = await mistakeDb.mistakeIndexJob.findFirst({ where: { mistakeId }, orderBy: { createdAt: 'desc' } })
    const chunks = await activeChunksOf(mistakeId)
    return job?.status === 'READY' && chunks.some((chunk) => chunk.text === '进位加错了')
  }, '索引重建后带上错因')
  const after = await activeChunksOf(mistakeId)
  // 错因单独成块，插在作答之后、解析之前；原有块原样保留。
  const chunkSummary = (chunk) => [chunk.chunkType, chunk.text]
  expect(before.map(chunkSummary)).toEqual([
    ['STEM', '12 × 8 = ▢'],
    ['ANSWER', '86'],
    ['EXPLANATION', '解析内容'],
  ])
  expect(after.map(chunkSummary)).toEqual([
    ['STEM', '12 × 8 = ▢'],
    ['ANSWER', '86'],
    ['ERROR_CAUSE', '进位加错了'],
    ['EXPLANATION', '解析内容'],
  ])
})

it('参数校验与内部令牌拦截', async () => {
  const noToken = await backfill({ limit: 5 }, '')
  expect(noToken.status).toBe(401)
  expect(noToken.body.type).toBe('MISTAKE_INTERNAL_UNAUTHORIZED')

  const token = await makeAccount('backfill-limit')
  const childId = await makeChild(token)
  // 请求体不是 JSON 对象的情形（如顶层字符串）在 body parser 就被 400 挡掉，到不了接口校验，
  // 由 internal-body 单测覆盖；这里只验「是 JSON、但字段不合法」。
  for (const body of [{ limit: 0 }, { limit: 201 }, { limit: 1.5 }, { childId: '' }, { childId: 7 }, { cursor: 7 }]) {
    const rejected = await backfill(body)
    expect(rejected.status, JSON.stringify(body)).toBe(400)
    expect(rejected.body.type, JSON.stringify(body)).toBe('MISTAKE_INVALID_BODY')
  }
  // null 与没传同义：limit 用默认值、游标从头开始，不报错。
  expect((await backfill({ childId, limit: null, cursor: null })).status).toBe(200)

  await collectThenForget(token, childId, [
    { result: 'WRONG', question: '12 × 8 = ▢', studentAnswer: '86', errorReason: '进位加错了' },
    { result: 'WRONG', question: '45 + 27 = ▢', studentAnswer: '62', errorReason: '个位忘进位' },
  ])
  // limit 参与分段：单次最多只扫描这么多条，批与批之间靠游标接续。
  const firstBatch = await backfill({ childId, limit: 1 })
  expect(firstBatch.body).toMatchObject({ scanned: 1, filled: 1 })
  expect(firstBatch.body.nextCursor).toEqual(expect.any(String))
  const secondBatch = await backfill({ childId, limit: 1, cursor: firstBatch.body.nextCursor })
  expect(secondBatch.body).toMatchObject({ scanned: 1, filled: 1 })
  // 取满一批时服务端不知道后面还有没有，照常给游标；再问一次空批才算扫完。
  expect(secondBatch.body.nextCursor).toEqual(expect.any(String))
  const thirdBatch = await backfill({ childId, limit: 1, cursor: secondBatch.body.nextCursor })
  expect(thirdBatch.body).toMatchObject({ scanned: 0, filled: 0, nextCursor: null })
})

/** 收录一道「批改判对/已订正」的题：批改侧没有错因可给，存量题只能靠推断补。 */
async function collectGradedCorrect(token, childId, studentAnswer) {
  const report = await seedGradingReport(childId, [
    { result: 'CORRECT', question: '在数轴上，原点及原点左边的点表示的数是（  ）', studentAnswer },
  ])
  await seedGradingPageFile(childId, report)
  const created = await createCollection(token, childId, [
    {
      clientItemId: `c_${Date.now()}`,
      collectionReason: 'CORRECTED',
      source: {
        type: 'GRADING_REPORT',
        reportId: report.reportId,
        frameId: report.frameIds[0],
        expectedRevision: 1,
      },
    },
  ])
  const finished = await waitForCollection(token, childId, created.body.collectionId, 30_000)
  expect(finished.items[0].status).toBe('COLLECTED')
  return finished.items[0].mistakeId
}

it('批改判对、批改侧没给错因的存量题，回填改为安排 AI 推断', async () => {
  const token = await makeAccount('bf-infer-correct')
  const childId = await makeChild(token)
  const mistakeId = await collectGradedCorrect(token, childId, '先选 B，划掉后订正为 C')
  // 模拟放宽前收录的存量题：当时只有拍题来源才排推断，这题没有任务。
  await mistakeDb.mistakeInferenceJob.deleteMany({ where: { mistakeId } })

  const result = await backfill({ childId })
  expect(result.body).toMatchObject({ scanned: 1, filled: 0, scheduledForInference: 1, nextCursor: null })

  // 回填当场跑一次：门禁栈替身判不出，落 READY 走降级文案
  const job = await mistakeDb.mistakeInferenceJob.findUniqueOrThrow({ where: { mistakeId } })
  expect(job).toMatchObject({ status: 'READY', attempts: 1 })
  const entry = await mistakeDb.mistakeEntry.findUniqueOrThrow({ where: { id: mistakeId } })
  // 批改错因栏保持空：推断不许冒充批改结论
  expect(entry.errorReason).toBeNull()
  expect(entry.inferredErrorStatus).toBe('READY')
})

it('没有作答的存量题回填不排推断，单独记 noAnswer', async () => {
  const token = await makeAccount('bf-infer-noanswer')
  const childId = await makeChild(token)
  const mistakeId = await collectGradedCorrect(token, childId, '')
  await mistakeDb.mistakeInferenceJob.deleteMany({ where: { mistakeId } })

  const result = await backfill({ childId })
  expect(result.body).toMatchObject({ scanned: 1, filled: 0, scheduledForInference: 0, nextCursor: null })
  expect(result.body.skipped.noAnswer).toBe(1)
  expect(await mistakeDb.mistakeInferenceJob.findUnique({ where: { mistakeId } })).toBeNull()
})
