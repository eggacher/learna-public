/** GPU 预览入口沿用网关鉴权及图片归属，不依赖 GPU 服务启用。 */
import { describe, expect, it } from 'vitest'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { newId } from '@server/http'
import { db, makeAccount, makeChild, request, uploadImage } from './support.mjs'
import { createLocalDiskStorage } from '../src/storage/local-disk-storage'
import { processedKey } from '../src/storage/storage.keys'
import sharp from 'sharp'

describe('GPU 预览入口权限', () => {
  it.skipIf(process.env.GPU_REVIEW_GATE_TEST !== '1')('原图预览保留上传图像素并建立独立快照', async () => {
    const token = await makeAccount()
    const childId = await makeChild(token)
    const image = await uploadImage(token, childId)
    const path = `/children/${childId}/grading-images/${image.body.imageId}/gpu-preview`
    const result = await request(path, { token, method: 'POST', body: { source: 'original' } })
    expect(result.status).toBe(200)
    expect(result.body.status).toBe('needs-review')
    const original = await readFile(resolve('test/fixtures/page.png'))
    const expected = await sharp(original).rotate().raw().toBuffer({ resolveWithObject: true })
    const actual = await sharp(Buffer.from(result.body.imageBase64, 'base64')).raw().toBuffer({ resolveWithObject: true })
    expect(actual.info.width).toBe(expected.info.width)
    expect(actual.info.height).toBe(expected.info.height)
    expect(actual.data.equals(expected.data)).toBe(true)
    const snapshot = await db.gradingGpuPreview.findUnique({ where: { id: result.body.previewId } })
    expect(snapshot.imageId).toBe(image.body.imageId)
    const draftPath = `${path}/${result.body.previewId}`
    const questions = [{ label: '复核题', regions: [{ x: 5, y: 5, width: 80, height: 80 }], materials: [] }]
    expect((await request(draftPath, { token, method: 'PATCH', body: { expectedRevision: 0, questions } })).status).toBe(200)
    const restored = await request(draftPath, { token })
    expect(restored.body.questions).toEqual(questions)
    expect(restored.body.imageBase64).toBe(result.body.imageBase64)
    const confirmed = await request(`${draftPath}/confirm`, { token, method: 'POST',
      headers: { 'Idempotency-Key': 'gpu-original-confirm' }, body: { expectedRevision: 1, acknowledgedPage: true } })
    expect(confirmed.status).toBe(201)
    let report
    for (let attempt = 0; attempt < 80; attempt += 1) {
      report = await request(`/children/${childId}/grading-reports/${confirmed.body.reportId}`, { token })
      if (report.body.status !== 'PROCESSING') break
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 250))
    }
    expect(report.body.status).toBe('COMPLETED')
    expect(report.body.frames[0].contentRegions.regions).toEqual(questions[0].regions)
    expect((await db.gradingReport.findUnique({ where: { id: confirmed.body.reportId } })).processedStorageKey)
      .toBe(snapshot.processedStorageKey)
    expect((await request(path, { token, method: 'POST', body: { source: 'unknown' } })).status).toBe(400)
  }, 120_000)

  it('不能预览其他孩子的图片', async () => {
    const token = await makeAccount()
    const firstChild = await makeChild(token)
    const secondChild = await makeChild(token)
    const image = await uploadImage(token, firstChild)
    const result = await request(`/children/${secondChild}/grading-images/${image.body.imageId}/gpu-preview`, {
      token, method: 'POST',
    })
    expect(result.status).toBe(404)
    expect(result.body.type).toBe('GRADING_IMAGE_NOT_FOUND')
  })

  it('健康判据降级的报告：确认后复活同一报告继续批改', async () => {
    const token = await makeAccount()
    const childId = await makeChild(token)
    const image = await uploadImage(token, childId)
    const uploaded = await db.gradingImage.findUnique({ where: { id: image.body.imageId } })
    // 造一份「待预览确认」报告：快照直接引用上传图（本身就是 PNG，尺寸一致）。
    const previewId = newId()
    const questions = [{ label: '1', regions: [{ x: 5, y: 5, width: 80, height: 80 }], materials: [] }]
    await db.gradingGpuPreview.create({ data: {
      id: previewId, childId, imageId: image.body.imageId,
      processedStorageKey: uploaded.storageKey, width: uploaded.width, height: uploaded.height,
      candidates: { status: 'needs-review', enhancementReasons: ['增强完成，请对照原图核对'],
        reasons: ['切题候选需要逐题核对'], questions, unassigned: [],
        associationSuggestions: [], continuationSuggestions: [] },
    } })
    const reportId = newId()
    await db.gradingReport.create({ data: {
      id: reportId, childId, imageId: image.body.imageId, status: 'PENDING_CONFIRM', pendingPreviewId: previewId,
    } })

    const idempotencyKey = `revive-${newId()}`
    const confirmPath = `/children/${childId}/grading-images/${image.body.imageId}/gpu-preview/${previewId}/confirm`
    const confirmed = await request(confirmPath, {
      token, method: 'POST', headers: { 'Idempotency-Key': idempotencyKey },
      body: { expectedRevision: 0, acknowledgedPage: true },
    })
    expect(confirmed.status).toBe(201)
    // 复用原报告：imageId 唯一，一份图只有一份报告。
    expect(confirmed.body.reportId).toBe(reportId)

    let report
    for (let attempt = 0; attempt < 80; attempt += 1) {
      report = await request(`/children/${childId}/grading-reports/${reportId}`, { token })
      if (report.body.status !== 'PROCESSING') break
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 250))
    }
    expect(report.body.status).toBe('COMPLETED')
    const row = await db.gradingReport.findUnique({ where: { id: reportId } })
    expect(row.gpuPreviewId).toBe(previewId)
    expect(row.pendingPreviewId).toBeNull()
    expect(row.confirmedGpuQuestions).toEqual(questions)

    // 幂等重放返回同一报告；换新键再确认则撞已批改约束。
    const replayed = await request(confirmPath, {
      token, method: 'POST', headers: { 'Idempotency-Key': idempotencyKey },
      body: { expectedRevision: 0, acknowledgedPage: true },
    })
    expect(replayed.status).toBe(201)
    expect(replayed.body.reportId).toBe(reportId)
    const again = await request(confirmPath, {
      token, method: 'POST', headers: { 'Idempotency-Key': `again-${newId()}` },
      body: { expectedRevision: 0, acknowledgedPage: true },
    })
    expect(again.status).toBe(409)
    expect(again.body.type).toBe('GRADING_IMAGE_ALREADY_USED')
  }, 60_000)

  it('缺少登录凭据不能发起预览', async () => {
    const token = await makeAccount()
    const childId = await makeChild(token)
    const image = await uploadImage(token, childId)
    const result = await request(`/children/${childId}/grading-images/${image.body.imageId}/gpu-preview`, {
      method: 'POST',
    })
    expect(result.status).toBe(401)
  })

  it('草稿按孩子和图片隔离，保存时校验题框与并发版本', async () => {
    const token = await makeAccount()
    const childId = await makeChild(token)
    const otherChild = await makeChild(token)
    const image = await uploadImage(token, childId)
    const original = await db.gradingImage.findUnique({ where: { id: image.body.imageId } })
    const previewId = newId()
    const box = { x: 1, y: 2, width: 40, height: 20 }
    const material = { x: 2, y: 1, width: 20, height: 2 }
    await db.gradingGpuPreview.create({ data: {
      id: previewId, childId, imageId: original.id, processedStorageKey: original.storageKey,
      width: original.width, height: original.height,
      candidates: { status: 'needs-review', enhancementReasons: ['待核对'], reasons: ['待核对'],
        questions: [{ label: '1', regions: [box], materials: [material] }],
        unassigned: [], associationSuggestions: [], continuationSuggestions: [] },
    } })
    const path = `/children/${childId}/grading-images/${original.id}/gpu-preview/${previewId}`
    const foreignPath = `/children/${otherChild}/grading-images/${original.id}/gpu-preview/${previewId}`
    const latestPath = `/children/${childId}/grading-images/gpu-preview-latest`
    expect((await request(latestPath, { token })).body).toEqual({ imageId: original.id, previewId })
    expect((await request(`/children/${otherChild}/grading-images/gpu-preview-latest`, { token })).body)
      .toEqual({ imageId: null, previewId: null })
    expect((await request(foreignPath, { token })).status).toBe(404)
    const initial = await request(path, { token })
    expect(initial.status).toBe(200)
    const originalImage = await fetch(initial.body.originalImageUrl)
    expect(originalImage.status).toBe(200)
    expect(Buffer.from(await originalImage.arrayBuffer())).toEqual(await readFile(resolve('test/fixtures/page.png')))
    expect(initial.body.revision).toBe(0)
    expect(initial.body.questions[0].materials).toEqual([material])
    const changed = { ...box, x: 3 }
    const saved = await request(path, { token, method: 'PATCH', body: { expectedRevision: 0, regions: [[changed]] } })
    expect(saved.status).toBe(200)
    expect(saved.body.revision).toBe(1)
    const reloaded = await request(path, { token })
    expect(reloaded.body.questions[0].regions).toEqual([changed])
    expect(reloaded.body.questions[0].materials).toEqual([material])
    expect(reloaded.body.status).toBe('needs-review')
    const originalSnapshot = await db.gradingGpuPreview.findUnique({ where: { id: previewId } })
    expect(originalSnapshot.candidates.questions[0].regions).toEqual([box])
    expect((await request(path, { token, method: 'PATCH', body: { expectedRevision: 0, regions: [[box]] } })).status).toBe(409)
    expect((await request(path, { token, method: 'PATCH', body: { expectedRevision: 1, regions: [[{ ...box, x: 99 }]] } })).status).toBe(400)
    const raced = await Promise.all([box, changed].map((region) => request(path, {
      token, method: 'PATCH', body: { expectedRevision: 1, regions: [[region]] },
    })))
    expect(raced.map((result) => result.status).sort()).toEqual([200, 409])
    const newArea = { x: 52, y: 3, width: 42, height: 20 }
    const plan = [
      { label: '1', regions: [changed, newArea], materials: [material] },
      { label: '1(2)', regions: [box], materials: [material] },
    ]
    const structured = await request(path, { token, method: 'PATCH', body: { expectedRevision: 2, questions: plan } })
    expect(structured.status).toBe(200)
    expect(structured.body.revision).toBe(3)
    expect((await request(path, { token })).body.questions).toEqual(plan)
    const noRegion = [{ label: '1', regions: [], materials: [] }]
    expect((await request(path, { token, method: 'PATCH', body: { expectedRevision: 3, questions: noRegion } })).status).toBe(400)
    const tooMany = Array.from({ length: 201 }, () => ({ label: '1', regions: [box], materials: [] }))
    expect((await request(path, { token, method: 'PATCH', body: { expectedRevision: 3, questions: tooMany } })).status).toBe(400)
    expect((await request(path, { token, method: 'PATCH', body: {
      expectedRevision: 3, questions: plan, regions: [[box]],
    } })).status).toBe(400)
    const legacy = await request(path, { token, method: 'PATCH', body: {
      expectedRevision: 3, regions: [[box, newArea], [changed]],
    } })
    expect(legacy.status).toBe(200)
    const afterLegacy = await request(path, { token })
    expect(afterLegacy.body.questions).toEqual([
      { ...plan[0], regions: [box, newArea] }, { ...plan[1], regions: [changed] },
    ])
    expect(afterLegacy.body.status).toBe('needs-review')
    expect(await db.gradingReport.findUnique({ where: { imageId: original.id } })).toBeNull()
    await db.gradingGpuPreview.update({ where: { id: previewId }, data: { draftPlan: { invalid: true } } })
    expect((await request(path, { token })).status).toBe(500)
    expect((await request(path, { token, method: 'PATCH', body: { expectedRevision: 4, regions: [[box]] } })).status).toBe(500)
  })

  it('42 个题框可保存复核，超过批改上限时不会创建报告', async () => {
    const token = await makeAccount()
    const childId = await makeChild(token)
    const image = await uploadImage(token, childId)
    const original = await db.gradingImage.findUnique({ where: { id: image.body.imageId } })
    const previewId = newId()
    const box = { x: 1, y: 2, width: 40, height: 20 }
    const questions = Array.from({ length: 42 }, (_, index) => ({ label: String(index + 1), regions: [box], materials: [] }))
    await db.gradingGpuPreview.create({ data: {
      id: previewId, childId, imageId: original.id, processedStorageKey: original.storageKey,
      width: original.width, height: original.height,
      candidates: { status: 'needs-review', enhancementReasons: ['待核对'], reasons: ['待核对'],
        questions, unassigned: [], associationSuggestions: [], continuationSuggestions: [] },
    } })
    const path = `/children/${childId}/grading-images/${original.id}/gpu-preview/${previewId}`
    const saved = await request(path, { token, method: 'PATCH', body: { expectedRevision: 0, questions } })
    expect(saved.status).toBe(200)
    expect((await request(path, { token })).body.questions).toEqual(questions)
    const confirmed = await request(`${path}/confirm`, { token, method: 'POST',
      headers: { 'Idempotency-Key': `dense-${previewId}` }, body: { expectedRevision: 1, acknowledgedPage: true } })
    expect(confirmed.status).toBe(400)
    expect(confirmed.body.type).toBe('GRADING_GPU_TOO_MANY_QUESTIONS')
    expect(await db.gradingReport.findUnique({ where: { imageId: original.id } })).toBeNull()
    expect((await db.gradingGpuPreview.findUnique({ where: { id: previewId } })).confirmedAt).toBeNull()
  })

  it.skipIf(process.env.GPU_REVIEW_GATE_TEST === '1')('未配置 GPU 时明确返回服务不可用', async () => {
    const token = await makeAccount()
    const childId = await makeChild(token)
    const image = await uploadImage(token, childId)
    const result = await request(`/children/${childId}/grading-images/${image.body.imageId}/gpu-preview`, {
      token, method: 'POST',
    })
    expect(result.status).toBe(503)
    expect(result.body.type).toBe('GRADING_GPU_PREVIEW_UNAVAILABLE')
  })

  it('明确确认后按同一增强图及多区域题框批改，并冻结草稿', async () => {
    const token = await makeAccount()
    const childId = await makeChild(token)
    const otherChild = await makeChild(token)
    const image = await uploadImage(token, childId)
    const original = await db.gradingImage.findUnique({ where: { id: image.body.imageId } })
    const storage = createLocalDiskStorage({ rootDir: process.env.GRADING_STORAGE_DIR,
      publicBaseUrl: 'http://localhost', secret: 'test-only' })
    const originalContent = await storage.read(original.storageKey)
    const previewId = newId()
    const key = processedKey(childId, previewId, 'image/png')
    await storage.put(key, originalContent.content, 'image/png')
    const first = { x: 2, y: 10, width: 40, height: 15 }
    const continuation = { x: 52, y: 4, width: 40, height: 20 }
    const material = { x: 2, y: 3, width: 35, height: 5 }
    const second = { x: 2, y: 40, width: 42, height: 15 }
    const questions = [
      { label: '15', regions: [first, continuation], materials: [material] },
      { label: '16(1)', regions: [second], materials: [material] },
    ]
    await db.gradingGpuPreview.create({ data: {
      id: previewId, childId, imageId: original.id, processedStorageKey: key,
      width: original.width, height: original.height, draftPlan: questions, revision: 2,
      candidates: { status: 'needs-review', enhancementReasons: ['待核对'], reasons: ['待核对'],
        questions: [{ label: '15', regions: [first], materials: [material] }],
        unassigned: [continuation], associationSuggestions: [], continuationSuggestions: [] },
    } })
    const path = `/children/${childId}/grading-images/${original.id}/gpu-preview/${previewId}`
    const confirmPath = `${path}/confirm`
    const confirm = (body, keyValue = 'gpu-confirm-test') => request(confirmPath, {
      token, method: 'POST', headers: { 'Idempotency-Key': keyValue }, body,
    })
    expect((await confirm({ expectedRevision: 2, acknowledgedPage: false })).status).toBe(400)
    expect((await confirm({ expectedRevision: 1, acknowledgedPage: true })).status).toBe(409)
    await db.gradingGpuPreview.update({ where: { id: previewId }, data: { width: original.width + 1 } })
    expect((await confirm({ expectedRevision: 2, acknowledgedPage: true })).status).toBe(500)
    expect((await db.gradingGpuPreview.findUnique({ where: { id: previewId } })).confirmedAt).toBeNull()
    await db.gradingGpuPreview.update({ where: { id: previewId }, data: { width: original.width } })
    await db.gradingGpuPreview.update({ where: { id: previewId }, data: {
      draftPlan: [{ label: '15', regions: [{ ...first, width: 0.001 }], materials: [] }],
    } })
    expect((await confirm({ expectedRevision: 2, acknowledgedPage: true })).status).toBe(400)
    expect((await db.gradingGpuPreview.findUnique({ where: { id: previewId } })).confirmedAt).toBeNull()
    await db.gradingGpuPreview.update({ where: { id: previewId }, data: { draftPlan: questions } })
    const foreign = await request(`/children/${otherChild}/grading-images/${original.id}/gpu-preview/${previewId}/confirm`, {
      token, method: 'POST', headers: { 'Idempotency-Key': 'foreign-confirm' },
      body: { expectedRevision: 2, acknowledgedPage: true },
    })
    expect(foreign.status).toBe(404)
    const attempts = await Promise.all([1, 2].map(() => confirm({ expectedRevision: 2, acknowledgedPage: true })))
    expect(attempts.map((result) => result.status)).toEqual([201, 201])
    expect(attempts[0].body.reportId).toBe(attempts[1].body.reportId)
    const reportId = attempts[0].body.reportId
    expect((await confirm({ expectedRevision: 3, acknowledgedPage: true })).status).toBe(409)
    expect((await request(path, { token, method: 'PATCH', body: { expectedRevision: 2, questions } })).status).toBe(409)
    expect((await request(path, { token })).body.confirmedReportId).toBe(reportId)
    let report
    for (let attempt = 0; attempt < 80; attempt += 1) {
      report = await request(`/children/${childId}/grading-reports/${reportId}`, { token })
      if (report.body.status !== 'PROCESSING') break
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 250))
    }
    expect(report.body.status).toBe('COMPLETED')
    expect(report.body.frames).toHaveLength(2)
    expect(report.body.frames[0].contentRegions).toEqual({ regions: [first, continuation], materials: [material] })
    expect(report.body.frames[1].contentRegions).toEqual({ regions: [second], materials: [material] })
    const storedReport = await db.gradingReport.findUnique({ where: { id: reportId } })
    expect(storedReport.processedStorageKey).toBe(key)
    expect(storedReport.preprocessingCode).toBe('gpu-confirmed')
    expect(storedReport.confirmedGpuQuestions).toEqual(questions)
    expect((await storage.read(key)).content.equals(originalContent.content)).toBe(true)
  }, 30_000)

  it('并发保存与确认不会同时成功或静默丢失修改', async () => {
    const token = await makeAccount()
    const childId = await makeChild(token)
    const image = await uploadImage(token, childId)
    const original = await db.gradingImage.findUnique({ where: { id: image.body.imageId } })
    const previewId = newId()
    const box = { x: 2, y: 10, width: 40, height: 15 }
    const questions = [{ label: '1', regions: [box], materials: [] }]
    await db.gradingGpuPreview.create({ data: {
      id: previewId, childId, imageId: original.id, processedStorageKey: original.storageKey,
      width: original.width, height: original.height,
      candidates: { status: 'needs-review', enhancementReasons: ['待核对'], reasons: ['待核对'],
        questions, unassigned: [], associationSuggestions: [], continuationSuggestions: [] },
    } })
    const path = `/children/${childId}/grading-images/${original.id}/gpu-preview/${previewId}`
    const changed = [{ label: '1', regions: [{ ...box, x: 3 }], materials: [] }]
    const [save, confirm] = await Promise.all([
      request(path, { token, method: 'PATCH', body: { expectedRevision: 0, questions: changed } }),
      request(`${path}/confirm`, { token, method: 'POST', headers: { 'Idempotency-Key': 'confirm-save-race' },
        body: { expectedRevision: 0, acknowledgedPage: true } }),
    ])
    expect([[200, 409], [409, 201]]).toContainEqual([save.status, confirm.status])
    const snapshot = await db.gradingGpuPreview.findUnique({ where: { id: previewId } })
    if (confirm.status === 201) {
      expect(snapshot.confirmedAt).not.toBeNull()
      expect((await db.gradingReport.findUnique({ where: { id: confirm.body.reportId } })).confirmedGpuQuestions)
        .toEqual(questions)
    } else {
      expect(snapshot.confirmedAt).toBeNull()
      expect(snapshot.draftPlan).toEqual(changed)
    }
  }, 30_000)

  it.skipIf(process.env.GPU_REVIEW_GATE_TEST !== '1')('真实网关调用 GPU 预览，结果仍待复核', async () => {
    const token = await makeAccount()
    const childId = await makeChild(token)
    const image = await uploadImage(token, childId)
    const result = await request(`/children/${childId}/grading-images/${image.body.imageId}/gpu-preview`, {
      token, method: 'POST',
    })
    expect(result.status).toBe(200)
    expect(result.body.status).toBe('needs-review')
    expect(result.body.previewId).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/)
    expect(result.body.imageBase64.length).toBeGreaterThan(0)
    expect(result.body.width).toBeGreaterThan(0)
    expect(result.body.height).toBeGreaterThan(0)
    expect(result.body.enhancementReasons.length).toBeGreaterThan(0)
    expect(result.body.reasons.length).toBeGreaterThan(0)
    const snapshot = await db.gradingGpuPreview.findUnique({ where: { id: result.body.previewId } })
    expect(snapshot).not.toBeNull()
    expect(snapshot.childId).toBe(childId)
    expect(snapshot.imageId).toBe(image.body.imageId)
    expect(snapshot.width).toBe(result.body.width)
    expect(snapshot.height).toBe(result.body.height)
    expect(snapshot.candidates.status).toBe('needs-review')
    const stored = await readFile(resolve(process.env.GRADING_STORAGE_DIR, snapshot.processedStorageKey))
    expect(stored.equals(Buffer.from(result.body.imageBase64, 'base64'))).toBe(true)
  }, 120_000)
})
