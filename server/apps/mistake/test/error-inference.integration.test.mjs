/**
 * 错因推断（S5）：收录即登记任务、回填安排推断、批改错因优先不被覆盖、人工清除后不再重跑。
 *
 * 2026-12-08 起口径放宽为「无批改错因 + 有作答 + 有原图」，不再限定拍题来源：
 * 批改判对/订正过的题同样推断，否则详情页永远空着。
 *
 * 门禁栈的推断器是受控替身（不读图、固定返回「判断不出」），所以这里验证的是
 * 登记与写回链路；真实模型下的推断内容由 docs 里的试跑记录负责，不在此重复。
 */
import { expect, it } from 'vitest'
import {
  createCollection,
  makeAccount,
  makeChild,
  mistakeDb,
  mistakeUrl,
  seedGradingPageFile,
  seedGradingReport,
  uploadMistakePhoto,
  waitForCollection,
} from './support.mjs'

const internalToken = process.env.INTERNAL_TOKEN ?? 'dev-internal-change-me'

function internalCall(path, { token = internalToken, body } = {}) {
  return fetch(`${mistakeUrl}/internal/mistakes${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { 'x-internal-token': token } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
}

/** 录入一道拍题来源的错题：拍题没有批改证据，是推断的原有来源。 */
async function collectPhoto(token, childId, question = '计算 (−2)³ 的值', answer = '−8') {
  const photo = await uploadMistakePhoto(token, childId)
  expect(photo.status).toBe(201)
  const created = await createCollection(token, childId, [
    {
      clientItemId: `c_${question.length}_${Date.now()}`,
      source: {
        type: 'DIRECT_PHOTO',
        photoId: photo.body.photoId,
        confirmed: { question, studentAnswer: answer },
      },
    },
  ])
  const finished = await waitForCollection(token, childId, created.body.collectionId)
  expect(finished.items[0].status).toBe('COLLECTED')
  return finished.items[0].mistakeId
}

it('拍题收录即登记推断任务，跑完落 READY；受控替身判不出时两栏为空、批改错因不动', async () => {
  const token = await makeAccount('infer-collect')
  const childId = await makeChild(token)
  const mistakeId = await collectPhoto(token, childId)

  const job = await mistakeDb.mistakeInferenceJob.findUniqueOrThrow({ where: { mistakeId } })
  expect(job.status).toBe('PENDING')
  expect(job.childId).toBe(childId)

  const run = await internalCall(`/${mistakeId}/error-inference/run`)
  expect(run.status).toBe(200)
  expect(await run.json()).toMatchObject({ status: 'READY', errorCode: 'MISTAKE_INFERENCE_UNCERTAIN' })

  const entry = await mistakeDb.mistakeEntry.findUniqueOrThrow({ where: { id: mistakeId } })
  expect(entry.inferredErrorReason).toBeNull()
  expect(entry.inferredErrorType).toBeNull()
  expect(entry.inferredErrorStatus).toBe('READY')
  // 批改错因这一栏不被推断触碰
  expect(entry.errorReason).toBeNull()
  // 推断不进索引：切片仍只取批改错因
  expect(entry.version).toBe(1)
})

it('批改错因优先：已有批改错因的题跑推断直接跳过，不写入覆盖', async () => {
  const token = await makeAccount('infer-graded')
  const childId = await makeChild(token)
  const mistakeId = await collectPhoto(token, childId, '求圆柱体积')

  // 模拟批改侧后来补上了错因（回填或申诉流程），此时推断任务仍在队列里。
  await mistakeDb.mistakeEntry.update({ where: { id: mistakeId }, data: { errorReason: '漏乘高' } })

  const run = await internalCall(`/${mistakeId}/error-inference/run`)
  expect(await run.json()).toMatchObject({ status: 'SKIPPED' })

  const entry = await mistakeDb.mistakeEntry.findUniqueOrThrow({ where: { id: mistakeId } })
  expect(entry.errorReason).toBe('漏乘高')
  expect(entry.inferredErrorReason).toBeNull()
})

it('人工清除：清空推断两栏并落 CLEARED，之后不会再被推断写回', async () => {
  const token = await makeAccount('infer-clear')
  const childId = await makeChild(token)
  const mistakeId = await collectPhoto(token, childId)

  // 直接写一条推断结果：门禁栈的替身判不出，清除接口要能在真有结果时生效。
  await mistakeDb.mistakeEntry.update({
    where: { id: mistakeId },
    data: { inferredErrorReason: '把 (−2)³ 算成了 −6', inferredErrorType: '计算错误', inferredErrorStatus: 'READY' },
  })
  await mistakeDb.mistakeInferenceJob.update({ where: { mistakeId }, data: { status: 'READY' } })

  const cleared = await internalCall(`/${mistakeId}/error-inference/clear`)
  expect(cleared.status).toBe(200)
  expect(await cleared.json()).toMatchObject({ cleared: true, reason: 'CLEARED' })

  const entry = await mistakeDb.mistakeEntry.findUniqueOrThrow({ where: { id: mistakeId } })
  expect(entry.inferredErrorReason).toBeNull()
  expect(entry.inferredErrorType).toBeNull()
  expect(entry.inferredErrorStatus).toBe('CLEARED')
  expect((await mistakeDb.mistakeInferenceJob.findUniqueOrThrow({ where: { mistakeId } })).status).toBe('CLEARED')

  // 再跑一次不会重新推断：任务已不是 PENDING，详情页保持降级文案。
  const again = await internalCall(`/${mistakeId}/error-inference/run`)
  expect(await again.json()).toMatchObject({ status: 'CLEARED' })
  // 重复清除返回 false，不报错
  const second = await internalCall(`/${mistakeId}/error-inference/clear`)
  expect(await second.json()).toMatchObject({ cleared: false, reason: 'NOTHING_TO_CLEAR' })
})

it('清除接口只认内部令牌', async () => {
  const token = await makeAccount('infer-token')
  const childId = await makeChild(token)
  const mistakeId = await collectPhoto(token, childId)

  const denied = await internalCall(`/${mistakeId}/error-inference/clear`, { token: '' })
  expect(denied.status).toBe(401)
  // 被拒的请求不能改动数据
  expect(
    (await mistakeDb.mistakeEntry.findUniqueOrThrow({ where: { id: mistakeId } })).inferredErrorStatus,
  ).toBe('NONE')
})

it('回填对拍题来源改为安排推断，不再算作「无批改来源」跳过', async () => {
  const token = await makeAccount('infer-backfill')
  const childId = await makeChild(token)
  const mistakeId = await collectPhoto(token, childId)

  const response = await internalCall('/error-reason-backfill', { body: { childId, limit: 50 } })
  expect(response.status).toBe(200)
  const result = await response.json()
  expect(result.scanned).toBe(1)
  expect(result.scheduledForInference).toBe(1)
  expect(result.skipped.noImage).toBe(0)
  // 旧口径的跳过项已移除
  expect(result.skipped).not.toHaveProperty('noGradingSource')

  // 回填当场跑一次：替身判不出，落 READY 而不是一直 PENDING
  const job = await mistakeDb.mistakeInferenceJob.findUniqueOrThrow({ where: { mistakeId } })
  expect(job.status).toBe('READY')
  expect(job.attempts).toBe(1)

  // 重复回填：推断已出结果，这题退出候选集，不再每轮白扫
  const again = await internalCall('/error-reason-backfill', { body: { childId, limit: 50 } })
  const againBody = await again.json()
  expect(againBody).toMatchObject({ scanned: 0, scheduledForInference: 0, nextCursor: null })
  expect((await mistakeDb.mistakeInferenceJob.findUniqueOrThrow({ where: { mistakeId } })).attempts).toBe(1)
})

/** 收录一道「批改判对/已订正」的题：批改侧没有错因可给，这是放宽后的推断对象。 */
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

it('批改判对/订正过、有作答和原图时也登记推断，详情不再永远留空', async () => {
  const token = await makeAccount('infer-graded-ok')
  const childId = await makeChild(token)
  const mistakeId = await collectGradedCorrect(token, childId, '先选 B，划掉后订正为 C')

  const entry = await mistakeDb.mistakeEntry.findUniqueOrThrow({ where: { id: mistakeId } })
  expect(entry.errorReason).toBeNull()
  // 批改来源的图是收录后留存的：图到位那一刻才够格推断
  expect(entry.imageStorageKey).toBeTruthy()
  const job = await mistakeDb.mistakeInferenceJob.findUnique({ where: { mistakeId } })
  expect(job?.status).toBe('PENDING')

  const run = await internalCall(`/${mistakeId}/error-inference/run`)
  expect(await run.json()).toMatchObject({ status: 'READY' })
  // 批改错因这一栏不被推断触碰
  expect((await mistakeDb.mistakeEntry.findUniqueOrThrow({ where: { id: mistakeId } })).errorReason).toBeNull()
})

it('没有作答的题不登记推断：宁可留空也不凭空编', async () => {
  const token = await makeAccount('infer-no-answer')
  const childId = await makeChild(token)
  const photo = await uploadMistakePhoto(token, childId)
  const created = await createCollection(token, childId, [
    {
      clientItemId: `c_${Date.now()}`,
      source: {
        type: 'DIRECT_PHOTO',
        photoId: photo.body.photoId,
        confirmed: { question: '写出一个比 -4 大的负整数', studentAnswer: null },
      },
    },
  ])
  const finished = await waitForCollection(token, childId, created.body.collectionId)
  const mistakeId = finished.items[0].mistakeId
  expect(await mistakeDb.mistakeInferenceJob.findUnique({ where: { mistakeId } })).toBeNull()

  // 任务被别处排上也不会跑出结果：worker 与登记录口同一判据。
  await mistakeDb.mistakeInferenceJob.create({ data: { mistakeId, childId, status: 'PENDING' } })
  const run = await internalCall(`/${mistakeId}/error-inference/run`)
  expect(await run.json()).toMatchObject({ status: 'SKIPPED' })
})
