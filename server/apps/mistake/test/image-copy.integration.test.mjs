/** 图片暂时取不到时仍完成收录，并持久登记可重试的留存任务。 */
import { describe, expect, it } from 'vitest'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createCollection, db, fixtures, makeAccount, makeChild, mistakeDb, mistakeUrl, reportSource, request, seedGradingReport, waitForCollection } from './support.mjs'

describe('题图留存与收录解耦', () => {
  it('模型取批改题图必须严格裁剪，不可回退为整页', async () => {
    const storageDir = process.env.GRADING_STORAGE_DIR ?? ''
    expect(storageDir.startsWith('.data-gate/')).toBe(true)
    const token = await makeAccount('s25strictcrop')
    const childId = await makeChild(token)
    const report = await seedGradingReport(childId, [{ result: 'WRONG', question: '如图求面积', studentAnswer: '' }])
    const imageDir = resolve(process.cwd(), '../grading', storageDir, 'images', childId)
    await mkdir(imageDir, { recursive: true })
    const imageBytes = await readFile(join(fixtures, 'page.png'))
    await writeFile(join(imageDir, `${report.imageId}.png`), imageBytes)
    const created = await createCollection(token, childId, [reportSource(report.reportId, report.frameIds[0])])
    const finished = await waitForCollection(token, childId, created.body.collectionId)
    const mistakeId = finished.items[0].mistakeId
    expect(finished.items[0].status).toBe('COLLECTED')
    const headers = { 'x-internal-token': process.env.INTERNAL_TOKEN ?? 'dev-internal-change-me' }
    const imageUrl = `${mistakeUrl}/internal/children/${childId}/mistakes/${mistakeId}/image`
    const cropped = await fetch(imageUrl, { headers })
    expect(cropped.status).toBe(200)
    expect(cropped.headers.get('content-type')).toContain('image/jpeg')
    await db.questionFrame.update({ where: { id: report.frameIds[0] }, data: { bboxWidth: 0 } })
    const unavailable = await fetch(imageUrl, { headers })
    expect(unavailable.status).toBe(404)
    // 普通留档接口继续保持原有的整页回退，不改变错题详情行为。
    const gradingUrl = process.env.GRADING_URL ?? 'http://localhost:3003'
    const fallback = await fetch(`${gradingUrl}/internal/children/${childId}/grading-frames/${report.reportId}/${report.frameIds[0]}/image`, { headers })
    expect(fallback.status).toBe(200)
    expect(Buffer.from(await fallback.arrayBuffer())).toEqual(imageBytes)
  })

  it('批改图片不可用时题目已收录，详情如实显示照片待留存', async () => {
    const token = await makeAccount('s5image')
    const childId = await makeChild(token)
    // 测试报告有题框但不落图片文件，模拟批改侧原图暂时不可取。
    const report = await seedGradingReport(childId)
    const created = await createCollection(token, childId, [reportSource(report.reportId, report.frameIds[0])])
    const finished = await waitForCollection(token, childId, created.body.collectionId)
    expect(finished.items[0].status).toBe('COLLECTED')
    const mistakeId = finished.items[0].mistakeId
    const job = await mistakeDb.mistakeImageCopyJob.findUniqueOrThrow({ where: { mistakeId } })
    expect(job).toMatchObject({ childId, reportId: report.reportId, frameId: report.frameIds[0], status: 'PENDING' })
    const detail = await request(`/children/${childId}/mistakes/${mistakeId}`, { token })
    expect(detail.status).toBe(200)
    expect(detail.body.imageStatus).toBe('PENDING')
    expect(detail.body.question).toBeTruthy()
  }, 30_000)
})
