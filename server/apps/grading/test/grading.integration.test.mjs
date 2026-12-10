/**
 * S4 A 小步集成验收：图片上传、报告创建（幂等）、报告读取、列表分页、隔离与签名。
 * 全部走真实网关 + 真实数据库；不调用任何模型，A 阶段也不产生题。
 */
import { describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import {
  createReport,
  db,
  fetchFile,
  gateway,
  makeAccount,
  makeChild,
  makeTask,
  request,
  uploadImage,
} from './support.mjs'

const setup = async () => {
  const token = await makeAccount()
  const childId = await makeChild(token)
  return { token, childId }
}

describe('图片上传', () => {
  it('上传真实 PNG 返回 imageId 与尺寸', async () => {
    const { token, childId } = await setup()
    const result = await uploadImage(token, childId)
    expect(result.status).toBe(201)
    expect(result.body.imageId).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/)
    expect(result.body.width).toBe(640)
    expect(result.body.height).toBe(860)
  })

  it('非图片内容被拒绝', async () => {
    const { token, childId } = await setup()
    const result = await uploadImage(token, childId, {
      bytes: Buffer.from('definitely not an image'),
      contentType: 'image/png',
    })
    expect(result.status).toBe(400)
    expect(result.body.type).toBe('GRADING_IMAGE_INVALID')
  })

  it('缺少 JWT 时不可上传', async () => {
    const { childId } = await setup()
    const form = new FormData()
    form.append('image', new Blob([Buffer.from([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' }), 'x.jpg')
    const response = await fetch(`${gateway}/api/v1/children/${childId}/grading-images`, {
      method: 'POST',
      body: form,
    })
    expect(response.status).toBe(401)
  })
})

describe('报告创建与幂等', () => {
  it('创建报告返回 PROCESSING，重复同 key 返回同一报告', async () => {
    const { token, childId } = await setup()
    const image = await uploadImage(token, childId)
    const key = randomUUID()

    const first = await createReport(token, childId, { imageId: image.body.imageId, subject: 'MATH' }, key)
    expect(first.status).toBe(201)
    expect(first.body.status).toBe('PROCESSING')

    const again = await createReport(token, childId, { imageId: image.body.imageId, subject: 'MATH' }, key)
    expect(again.status).toBe(201)
    expect(again.body.reportId).toBe(first.body.reportId)
  })

  it('同 key 换参数返回 409，且不产生第二份报告', async () => {
    const { token, childId } = await setup()
    const image = await uploadImage(token, childId)
    const key = randomUUID()

    const first = await createReport(token, childId, { imageId: image.body.imageId, subject: 'MATH' }, key)
    expect(first.status).toBe(201)

    const conflict = await createReport(token, childId, { imageId: image.body.imageId, subject: 'ENGLISH' }, key)
    expect(conflict.status).toBe(409)
    expect(conflict.body.type).toBe('GRADING_IDEMPOTENCY_CONFLICT')
  })

  it('同一张图换 key 重复提交被拒，避免重复计费', async () => {
    const { token, childId } = await setup()
    const image = await uploadImage(token, childId)
    expect((await createReport(token, childId, { imageId: image.body.imageId, subject: 'MATH' })).status).toBe(201)

    const duplicate = await createReport(token, childId, { imageId: image.body.imageId, subject: 'MATH' })
    expect(duplicate.status).toBe(409)
    expect(duplicate.body.type).toBe('GRADING_IMAGE_ALREADY_USED')
  })

  it('缺少 Idempotency-Key 时拒绝创建', async () => {
    const { token, childId } = await setup()
    const image = await uploadImage(token, childId)
    const result = await request(`/children/${childId}/grading-reports`, {
      token,
      method: 'POST',
      body: { imageId: image.body.imageId, subject: 'MATH' },
    })
    expect(result.status).toBe(400)
    expect(result.body.type).toBe('GRADING_IDEMPOTENCY_KEY_REQUIRED')
  })

  it('学科只接受数学或英语', async () => {
    const { token, childId } = await setup()
    const image = await uploadImage(token, childId)
    const result = await createReport(token, childId, { imageId: image.body.imageId, subject: 'CHINESE' })
    expect(result.status).toBe(400)
    expect(result.body.type).toBe('GRADING_SUBJECT_INVALID')
  })

  it('引用不存在的图片返回 404', async () => {
    const { token, childId } = await setup()
    const result = await createReport(token, childId, {
      imageId: '01M659SHSFHST4Z3W4VRSMVKPT',
      subject: 'MATH',
    })
    expect(result.status).toBe(404)
    expect(result.body.type).toBe('GRADING_IMAGE_NOT_FOUND')
  })
})

describe('报告继续批改', () => {
  it.each(['FAILED', 'PENDING_CONFIRM'])('%s 报告复用原报告继续处理', async (status) => {
    const { token, childId } = await setup()
    const image = await uploadImage(token, childId)
    const reportId = randomUUID()
    await db.gradingReport.create({ data: {
      id: reportId, childId, imageId: image.body.imageId, status,
      failureCode: status === 'FAILED' ? 'MODEL_UNAVAILABLE' : null,
    } })
    const result = await request(`/children/${childId}/grading-reports/${reportId}/retry`, {
      token, method: 'POST',
    })
    expect(result.status).toBe(200)
    expect(result.body.reportId).toBe(reportId)
    expect(['PROCESSING', 'COMPLETED']).toContain(result.body.status)
    expect(await db.gradingReport.count({ where: { imageId: image.body.imageId } })).toBe(1)
  })

  it('不能重试其他孩子的报告', async () => {
    const owner = await setup()
    const otherChild = await makeChild(owner.token)
    const image = await uploadImage(owner.token, owner.childId)
    const reportId = randomUUID()
    await db.gradingReport.create({ data: {
      id: reportId, childId: owner.childId, imageId: image.body.imageId, status: 'FAILED',
    } })
    const result = await request(`/children/${otherChild}/grading-reports/${reportId}/retry`, {
      token: owner.token, method: 'POST',
    })
    expect(result.status).toBe(404)
  })
})

describe('孩子隔离', () => {
  it('不能引用别的孩子的图片', async () => {
    const owner = await setup()
    const stranger = await setup()
    const image = await uploadImage(owner.token, owner.childId)

    const result = await createReport(stranger.token, stranger.childId, {
      imageId: image.body.imageId,
      subject: 'MATH',
    })
    expect(result.status).toBe(404)
    expect(result.body.type).toBe('GRADING_IMAGE_NOT_FOUND')
  })

  it('同一账号下另一个孩子也读不到报告', async () => {
    const token = await makeAccount()
    const childA = await makeChild(token, '老大')
    const childB = await makeChild(token, '老二')
    const image = await uploadImage(token, childA)
    const created = await createReport(token, childA, { imageId: image.body.imageId, subject: 'MATH' })
    expect(created.status).toBe(201)

    const foreign = await request(`/children/${childB}/grading-reports/${created.body.reportId}`, { token })
    expect(foreign.status).toBe(404)
    expect(foreign.body.type).toBe('GRADING_REPORT_NOT_FOUND')
  })

  it('别的账号访问该报告的 childId 一律 403', async () => {
    const owner = await setup()
    const stranger = await makeAccount()
    const image = await uploadImage(owner.token, owner.childId)
    const created = await createReport(owner.token, owner.childId, {
      imageId: image.body.imageId,
      subject: 'MATH',
    })

    const result = await request(`/children/${owner.childId}/grading-reports/${created.body.reportId}`, {
      token: stranger,
    })
    expect(result.status).toBe(403)
    expect(result.body.type).toBe('ACCOUNT_CHILD_NOT_OWNED')
  })
})

describe('报告读取与签名地址', () => {
  it('新报告题框为空、给原图签名地址、处理图尚未产生', async () => {
    const { token, childId } = await setup()
    const image = await uploadImage(token, childId)
    const created = await createReport(token, childId, { imageId: image.body.imageId, subject: 'MATH' })

    const detail = await request(`/children/${childId}/grading-reports/${created.body.reportId}`, { token })
    expect(detail.status).toBe(200)
    expect(detail.body.status).toBe('PROCESSING')
    expect(detail.body.subject).toBe('MATH')
    expect(detail.body.frames).toEqual([])
    expect(detail.body.processedImageUrl).toBe(null)
    expect(detail.body.failureCode).toBe(null)
    expect(detail.body.originalImageUrl).toContain('/api/v1/grading-files/')
  })

  it('签名地址不带 JWT 也能取到图片，且返回正确类型', async () => {
    const { token, childId } = await setup()
    const image = await uploadImage(token, childId)
    const created = await createReport(token, childId, { imageId: image.body.imageId, subject: 'MATH' })
    const detail = await request(`/children/${childId}/grading-reports/${created.body.reportId}`, { token })

    const file = await fetchFile(detail.body.originalImageUrl)
    expect(file.status).toBe(200)
    expect(file.contentType).toContain('image/png')
  })

  it('篡改签名的地址被拒绝', async () => {
    const { token, childId } = await setup()
    const image = await uploadImage(token, childId)
    const created = await createReport(token, childId, { imageId: image.body.imageId, subject: 'MATH' })
    const detail = await request(`/children/${childId}/grading-reports/${created.body.reportId}`, { token })

    const tampered = detail.body.originalImageUrl.replace(/sig=.*/, 'sig=tampered')
    const file = await fetchFile(tampered)
    expect(file.status).toBe(403)
  })

  it('延长过期时间的地址被拒绝', async () => {
    const { token, childId } = await setup()
    const image = await uploadImage(token, childId)
    const created = await createReport(token, childId, { imageId: image.body.imageId, subject: 'MATH' })
    const detail = await request(`/children/${childId}/grading-reports/${created.body.reportId}`, { token })

    const extended = detail.body.originalImageUrl.replace(/exp=(\d+)/, (_m, exp) => `exp=${Number(exp) + 86400}`)
    const file = await fetchFile(extended)
    expect(file.status).toBe(403)
  })
})

describe('报告列表', () => {
  it('按新到旧返回，游标可翻页且不重复', async () => {
    const { token, childId } = await setup()
    const reportIds = []
    for (let i = 0; i < 3; i += 1) {
      const image = await uploadImage(token, childId)
      const created = await createReport(token, childId, { imageId: image.body.imageId, subject: 'MATH' })
      expect(created.status).toBe(201)
      reportIds.push(created.body.reportId)
    }

    const firstPage = await request(`/children/${childId}/grading-reports?limit=2`, { token })
    expect(firstPage.status).toBe(200)
    expect(firstPage.body.items).toHaveLength(2)
    expect(firstPage.body.nextCursor).toBeTruthy()
    // 新到旧：最后创建的报告排第一
    expect(firstPage.body.items[0].reportId).toBe(reportIds[2])

    const secondPage = await request(
      `/children/${childId}/grading-reports?limit=2&cursor=${firstPage.body.nextCursor}`,
      { token },
    )
    expect(secondPage.status).toBe(200)
    expect(secondPage.body.items).toHaveLength(1)
    expect(secondPage.body.nextCursor).toBe(null)
    const all = [...firstPage.body.items, ...secondPage.body.items].map((item) => item.reportId)
    expect(new Set(all).size).toBe(3)
  })

  it('列表项带缩略图签名地址与计数', async () => {
    const { token, childId } = await setup()
    const image = await uploadImage(token, childId)
    await createReport(token, childId, { imageId: image.body.imageId, subject: 'MATH' })

    const page = await request(`/children/${childId}/grading-reports`, { token })
    expect(page.body.items[0].frameCount).toBe(0)
    expect(page.body.items[0].wrongCount).toBe(0)
    expect(page.body.items[0].thumbnailUrl).toContain('/api/v1/grading-files/')
  })

  it('没成功的报告不入历史列表', async () => {
    const { token, childId } = await setup()
    const reportIds = []
    for (let i = 0; i < 2; i += 1) {
      const image = await uploadImage(token, childId)
      const created = await createReport(token, childId, { imageId: image.body.imageId, subject: 'MATH' })
      expect(created.status).toBe(201)
      reportIds.push(created.body.reportId)
    }
    // 真实失败由流水线写库，这里直接改状态等价：把最新一份标成「没成功」。
    await db.gradingReport.update({
      where: { id: reportIds[1] },
      data: { status: 'FAILED', failureCode: 'MODEL_TIMEOUT' },
    })

    // 最新一份没成功：它本该排第一，但列表里只剩成功那份，游标也到头了。
    const page = await request(`/children/${childId}/grading-reports`, { token })
    expect(page.status).toBe(200)
    expect(page.body.items.map((item) => item.reportId)).toEqual([reportIds[0]])
    expect(page.body.nextCursor).toBe(null)
  })

  it('翻页间隙游标报告变没成功，下一页不丢不重', async () => {
    const { token, childId } = await setup()
    const reportIds = []
    for (let i = 0; i < 3; i += 1) {
      const image = await uploadImage(token, childId)
      const created = await createReport(token, childId, { imageId: image.body.imageId, subject: 'MATH' })
      expect(created.status).toBe(201)
      reportIds.push(created.body.reportId)
    }

    const firstPage = await request(`/children/${childId}/grading-reports?limit=2`, { token })
    expect(firstPage.status).toBe(200)
    expect(firstPage.body.items.map((item) => item.reportId)).toEqual([reportIds[2], reportIds[1]])

    // 翻页间隙：游标（首页最后一条）刚好变没成功，被列表过滤掉。
    await db.gradingReport.update({
      where: { id: firstPage.body.nextCursor },
      data: { status: 'FAILED', failureCode: 'MODEL_TIMEOUT' },
    })
    const secondPage = await request(
      `/children/${childId}/grading-reports?limit=2&cursor=${firstPage.body.nextCursor}`,
      { token },
    )
    // 游标坐标不受过滤影响：剩下的成功报告不丢不重。
    expect(secondPage.status).toBe(200)
    expect(secondPage.body.items.map((item) => item.reportId)).toEqual([reportIds[0]])
    expect(secondPage.body.nextCursor).toBe(null)
  })
})

describe('任务关联', () => {
  it('带自己的 taskId 可以创建报告', async () => {
    const { token, childId } = await setup()
    const taskId = await makeTask(token, childId)
    const image = await uploadImage(token, childId)

    const created = await createReport(token, childId, {
      imageId: image.body.imageId,
      subject: 'MATH',
      taskId,
    })
    expect(created.status).toBe(201)

    const detail = await request(`/children/${childId}/grading-reports/${created.body.reportId}`, { token })
    expect(detail.body.taskId).toBe(taskId)
  })

  it('引用别的孩子的 taskId 返回 404', async () => {
    const owner = await setup()
    const stranger = await setup()
    const foreignTask = await makeTask(owner.token, owner.childId)
    const image = await uploadImage(stranger.token, stranger.childId)

    const created = await createReport(stranger.token, stranger.childId, {
      imageId: image.body.imageId,
      subject: 'MATH',
      taskId: foreignTask,
    })
    expect(created.status).toBe(404)
    expect(created.body.type).toBe('GRADING_TASK_NOT_FOUND')
  })
})

describe('断网重试与并发重试', () => {
  it('同 key 并发 3 次只产生一份报告（模拟重试同时到达）', async () => {
    const { token, childId } = await setup()
    const image = await uploadImage(token, childId)
    const key = randomUUID()
    const body = { imageId: image.body.imageId, subject: 'MATH' }

    const results = await Promise.all([
      createReport(token, childId, body, key),
      createReport(token, childId, body, key),
      createReport(token, childId, body, key),
    ])
    for (const result of results) expect(result.status).toBe(201)
    const ids = new Set(results.map((result) => result.body.reportId))
    expect(ids.size).toBe(1)

    // 库里确实只有一条：并发没有偷偷建出孤儿报告
    const page = await request(`/children/${childId}/grading-reports`, { token })
    expect(page.body.items).toHaveLength(1)
  })

  it('首次请求已成功但客户端没收到响应时，重试拿回同一报告且不重复计费', async () => {
    const { token, childId } = await setup()
    const image = await uploadImage(token, childId)
    const key = randomUUID()
    const body = { imageId: image.body.imageId, subject: 'ENGLISH' }

    const lost = await createReport(token, childId, body, key)
    expect(lost.status).toBe(201)
    // 第二次即客户端超时重试：语义上必须等价于原来那次
    const retried = await createReport(token, childId, body, key)
    expect(retried.status).toBe(201)
    expect(retried.body.reportId).toBe(lost.body.reportId)
  })
})
