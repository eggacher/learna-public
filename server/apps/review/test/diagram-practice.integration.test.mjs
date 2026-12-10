/** 带图练习经网关、错题服务和复习服务校验完整出题链路。 */
import { afterAll, describe, expect, it } from 'vitest'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createCollection, fixtures, reportSource, seedGradingReport, uploadMistakePhoto, waitForCollection } from '../../mistake/test/support.mjs'
import { addDays, createAttempt, createPractice, makeAccount, makeChild, mistakeDb, reviewDb, runDailyPlan, seedSchedule, shanghaiDate, submitAttempt, waitForAttempt } from './support.mjs'

async function createPhotoMistake(confirmed) {
  const token = await makeAccount('s25diagram')
  const childId = await makeChild(token)
  const photo = await uploadMistakePhoto(token, childId)
  const collection = await createCollection(token, childId, [{
    clientItemId: 'photo',
    source: { type: 'DIRECT_PHOTO', photoId: photo.body.photoId, confirmed },
  }])
  const finished = await waitForCollection(token, childId, collection.body.collectionId)
  expect(finished.items[0].status).toBe('COLLECTED')
  const mistakeId = finished.items[0].mistakeId
  const point = await mistakeDb.knowledgePoint.findFirstOrThrow({ where: { label: '多位数的乘法' } })
  await mistakeDb.mistakeEntry.update({ where: { id: mistakeId }, data: {
    subject: 'MATH', knowledgePointId: point.id, classificationStatus: 'CLASSIFIED',
  } })
  return { token, childId, mistakeId }
}

afterAll(async () => {
  await mistakeDb.$disconnect()
  await reviewDb.$disconnect()
})

describe('S25 带图举一反三', () => {
  it('确认带图的题经真实内部接口取图，模板图与题干一同返回', async () => {
    const { token, childId, mistakeId } = await createPhotoMistake({ question: '如图统计数据', subject: 'MATH', hasDiagram: true })
    const created = await createPractice(token, childId, mistakeId)
    expect(created.status).toBe(201)
    const view = await waitForAttempt(token, childId, created.body.practiceId, ['READY', 'GENERATION_FAILED'])
    expect(view.status).toBe('READY')
    expect(view.questionDiagram).toMatchObject({ type: 'TABLE', entries: [{ label: '甲组', value: 12 }, { label: '乙组', value: 7 }] })
    expect(view.question).toContain('一共')
    expect(view).not.toHaveProperty('standardAnswer')
    const submitted = await submitAttempt(token, childId, created.body.practiceId, { text: '19棵' })
    expect(submitted.status).toBe(200)
    const judged = await waitForAttempt(token, childId, created.body.practiceId, ['JUDGED'])
    expect(judged.result).toBe('CORRECT')
    expect(judged.judgingMode).toBe('EXACT')
  })

  it('批改来源严格裁出题框后，复习服务经内部接口取图出题', async () => {
    const storageDir = process.env.GRADING_STORAGE_DIR ?? ''
    expect(storageDir.startsWith('.data-gate/')).toBe(true)
    const token = await makeAccount('s25grading')
    const childId = await makeChild(token)
    const report = await seedGradingReport(childId, [{ result: 'WRONG', question: '如图统计数据', studentAnswer: '' }])
    const imageDir = resolve(process.cwd(), '../grading', storageDir, 'images', childId)
    await mkdir(imageDir, { recursive: true })
    await writeFile(join(imageDir, `${report.imageId}.png`), await readFile(join(fixtures, 'page.png')))
    const collection = await createCollection(token, childId, [reportSource(report.reportId, report.frameIds[0])])
    const finished = await waitForCollection(token, childId, collection.body.collectionId)
    const mistakeId = finished.items[0].mistakeId
    const point = await mistakeDb.knowledgePoint.findFirstOrThrow({ where: { label: '多位数的乘法' } })
    await mistakeDb.mistakeEntry.update({ where: { id: mistakeId }, data: {
      knowledgePointId: point.id, classificationStatus: 'CLASSIFIED', hasDiagram: true, diagramAssessmentStatus: 'CONFIRMED',
    } })
    const created = await createPractice(token, childId, mistakeId)
    const view = await waitForAttempt(token, childId, created.body.practiceId, ['READY', 'GENERATION_FAILED'])
    expect(view.status).toBe('READY')
    expect(view.questionDiagram?.type).toBe('TABLE')
  })

  it('确认无图的错题继续走纯文字出题', async () => {
    const { token, childId, mistakeId } = await createPhotoMistake({ question: '12 × 8 = ▢', subject: 'MATH', hasDiagram: false })
    const created = await createPractice(token, childId, mistakeId)
    const view = await waitForAttempt(token, childId, created.body.practiceId, ['READY', 'GENERATION_FAILED'])
    expect(view.status).toBe('READY')
    expect(view.question).toContain('×')
    expect(view.questionDiagram).toBeNull()
  })

  it('未知判图状态不作为纯文字题出题', async () => {
    const { token, childId, mistakeId } = await createPhotoMistake({ question: '图像待确认', subject: 'MATH' })
    const created = await createPractice(token, childId, mistakeId)
    const view = await waitForAttempt(token, childId, created.body.practiceId, ['READY', 'GENERATION_FAILED'])
    expect(view.status).toBe('GENERATION_FAILED')
    expect(view.errorCode).toBe('REVIEW_DIAGRAM_PENDING')
    expect(view.question).toBeNull()
  })

  it('确认带图但题图丢失时暂不出题', async () => {
    const { token, childId, mistakeId } = await createPhotoMistake({ question: '如图', subject: 'MATH', hasDiagram: true })
    await mistakeDb.mistakeEntry.update({ where: { id: mistakeId }, data: { imageStorageKey: null } })
    const created = await createPractice(token, childId, mistakeId)
    const view = await waitForAttempt(token, childId, created.body.practiceId, ['READY', 'GENERATION_FAILED'])
    expect(view.status).toBe('GENERATION_FAILED')
    expect(view.errorCode).toBe('REVIEW_DIAGRAM_PENDING')
  })

  it('今日复习的已确认 C 档按拍板维持原有文字出题', async () => {
    const { token, childId, mistakeId } = await createPhotoMistake({ question: 'S25_FAKE_C 如图', subject: 'MATH', hasDiagram: true })
    const today = shanghaiDate()
    const schedule = await seedSchedule(childId, {
      mistakeId, nextReviewDate: addDays(today, -1), firstReviewDate: addDays(today, -2),
    })
    await runDailyPlan(undefined, childId)
    const created = await createAttempt(token, childId, schedule.id)
    expect(created.status).toBe(201)
    const view = await waitForAttempt(token, childId, created.body.attemptId, ['READY', 'GENERATION_FAILED'])
    expect(view.status).toBe('READY')
    expect(view.questionDiagram).toBeNull()
  })

  it('英语带图题按 C 档不提供新题', async () => {
    const { token, childId, mistakeId } = await createPhotoMistake({ question: '看图写单词', subject: 'ENGLISH', hasDiagram: true })
    await mistakeDb.mistakeEntry.update({ where: { id: mistakeId }, data: { subject: 'ENGLISH' } })
    const created = await createPractice(token, childId, mistakeId)
    const view = await waitForAttempt(token, childId, created.body.practiceId, ['READY', 'GENERATION_FAILED'])
    expect(view.status).toBe('GENERATION_FAILED')
    expect(view.errorCode).toBe('REVIEW_DIAGRAM_UNSUPPORTED')
  })

  it('生成器答案与图表不一致时不向孩子提供新题', async () => {
    const { token, childId, mistakeId } = await createPhotoMistake({ question: 'S25_FAKE_BAD 如图', subject: 'MATH', hasDiagram: true })
    const created = await createPractice(token, childId, mistakeId)
    const view = await waitForAttempt(token, childId, created.body.practiceId, ['READY', 'GENERATION_FAILED'])
    expect(view.status).toBe('GENERATION_FAILED')
    expect(view.errorCode).toBe('REVIEW_DIAGRAM_UNSUPPORTED')
    expect(view.question).toBeNull()
  })

  it('不支持的图不向孩子提供新题', async () => {
    const { token, childId, mistakeId } = await createPhotoMistake({ question: 'S25_FAKE_C 如图', subject: 'MATH', hasDiagram: true })
    const created = await createPractice(token, childId, mistakeId)
    const view = await waitForAttempt(token, childId, created.body.practiceId, ['READY', 'GENERATION_FAILED'])
    expect(view.status).toBe('GENERATION_FAILED')
    expect(view.errorCode).toBe('REVIEW_DIAGRAM_UNSUPPORTED')
    expect(view.question).toBeNull()
  })
})
