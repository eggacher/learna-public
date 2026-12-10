/**
 * S5 A 小步集成验收：收录操作、列表/详情、隔离、幂等、恢复。
 * 走真实网关 + 真实数据库；批改侧数据直接落库造，不重测 S4 批改链路。
 */
import { describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import {
  collectWithKnowledgePoint,
  createCollection,
  db,
  login,
  makeAccount,
  makeAccountWithCredentials,
  makeChild,
  mistakeDb,
  reportSource,
  request,
  seedGradingReport,
  seedUnclassified,
  uploadMistakePhoto,
  waitForCollection,
} from './support.mjs'

const setup = async () => {
  const token = await makeAccount('s5a')
  const childId = await makeChild(token, '错题本测试')
  return { token, childId }
}

describe('AC-004 只收录孩子选中的错题', () => {
  it('只收录选中的题，未选中的不入库', async () => {
    const { token, childId } = await setup()
    const { reportId, frameIds } = await seedGradingReport(childId)

    const created = await createCollection(token, childId, [reportSource(reportId, frameIds[1])])
    expect(created.status).toBe(201)

    const finished = await waitForCollection(token, childId, created.body.collectionId)
    expect(finished.status).toBe('COMPLETED')
    expect(finished.items).toHaveLength(1)
    expect(finished.items[0].status).toBe('COLLECTED')
    expect(finished.items[0].mistakeId).toBeTruthy()

    const list = await request(`/children/${childId}/mistakes`, { token })
    expect(list.status).toBe(200)
    // 只选了一题，另一题即便也是判错也不该自动进来
    expect(list.body.items).toHaveLength(1)
    expect(list.body.items[0].questionExcerpt).toContain('3/4')
  })

  it('收录后详情带回原题、分类、来源与资格', async () => {
    const { token, childId } = await setup()
    // 分类结果由测试写库（见 collectWithKnowledgePoint）：本用例验的是详情视图组装，
    // 分类本身由 AC-016 与分类器单测覆盖，不该在这里赌开发机的分类器配置
    const { mistakeId, seed } = await collectWithKnowledgePoint(token, childId)
    const { reportId, frameIds } = seed

    const detail = await request(`/children/${childId}/mistakes/${mistakeId}`, { token })
    expect(detail.status).toBe(200)
    const detailBody = detail.body
    expect(detailBody.question).toBe('12 × 8 = ▢')
    expect(detailBody.studentAnswer).toBe('86')
    // 错因与解题思路是两栏：批改侧判错理由不能混进讲解。
    expect(detailBody.errorReason).toBe('进位加错了')
    expect(detailBody.explanation).toBe('解析内容')
    expect(detailBody.knowledgePoint.subject).toBe('MATH')
    expect(detailBody.knowledgePoint.path).toMatch(/^MATH\//)
    expect(detailBody.eligibility).toBe('ACTIVE')
    expect(detailBody.sources).toHaveLength(1)
    expect(detailBody.sources[0].sourceRef).toMatchObject({
      type: 'GRADING_REPORT',
      reportId,
      frameId: frameIds[0],
    })
  })
})

describe('AC-057 入库资格', () => {
  const withStatus = async (childId, frameId, data) => {
    await db.questionFrame.update({ where: { id: frameId }, data })
  }

  it('申诉中不可收录', async () => {
    const { token, childId } = await setup()
    const { reportId, frameIds } = await seedGradingReport(childId)
    await withStatus(childId, frameIds[0], { appealStatus: 'APPEALING' })

    const created = await createCollection(token, childId, [reportSource(reportId, frameIds[0])])
    const finished = await waitForCollection(token, childId, created.body.collectionId)
    expect(finished.items[0].status).toBe('REJECTED')
    expect(finished.items[0].errorCode).toBe('MISTAKE_SOURCE_NOT_ELIGIBLE')
  })

  it('待确认与改判正确都不可收录', async () => {
    const { token, childId } = await setup()
    const { reportId, frameIds } = await seedGradingReport(childId, [
      { result: 'UNDETERMINED', question: '5/6 + 1/6 = ▢', studentAnswer: '涂改' },
      { result: 'CORRECT', question: '7 × 6 = ▢', studentAnswer: '42' },
    ])
    await withStatus(childId, frameIds[0], { appealStatus: 'UNDETERMINED' })
    await withStatus(childId, frameIds[1], { appealStatus: 'OVERTURNED' })

    const created = await createCollection(token, childId, [
      reportSource(reportId, frameIds[0]),
      reportSource(reportId, frameIds[1]),
    ])
    const finished = await waitForCollection(token, childId, created.body.collectionId)
    expect(finished.items.map((item) => item.status)).toEqual(['REJECTED', 'REJECTED'])
  })

  it('维持原判恢复可选收录', async () => {
    const { token, childId } = await setup()
    const { reportId, frameIds } = await seedGradingReport(childId)
    await withStatus(childId, frameIds[0], { result: 'WRONG', appealStatus: 'UPHELD' })

    const created = await createCollection(token, childId, [reportSource(reportId, frameIds[0])])
    const finished = await waitForCollection(token, childId, created.body.collectionId)
    expect(finished.items[0].status).toBe('COLLECTED')
  })

  it('版本过期的收录被拒绝，不自动收录新版本', async () => {
    const { token, childId } = await setup()
    const { reportId, frameIds } = await seedGradingReport(childId)
    await withStatus(childId, frameIds[0], { revision: 3 })

    const created = await createCollection(token, childId, [reportSource(reportId, frameIds[0], 1)])
    const finished = await waitForCollection(token, childId, created.body.collectionId)
    expect(finished.items[0].status).toBe('REJECTED')
    expect(finished.items[0].errorCode).toBe('MISTAKE_SOURCE_REVISION_CONFLICT')
  })

  it('不存在的报告来源被拒绝', async () => {
    const { token, childId } = await setup()
    const created = await createCollection(token, childId, [
      reportSource(`rpt_${randomUUID().replaceAll('-', '').slice(0, 20)}`, 'frm_missing', 1),
    ])
    const finished = await waitForCollection(token, childId, created.body.collectionId)
    expect(finished.items[0].status).toBe('REJECTED')
    expect(finished.items[0].errorCode).toBe('MISTAKE_SOURCE_NOT_FOUND')
  })
})

describe('AC-016 入库前分类', () => {
  /**
   * 分类与收录解耦（拍板于本次重构）：收录先落库，分类由 worker 异步补齐。
   * AC-016 原本写着「分类失败流程待定」，这里把它钉成：失败不丢题，带原因与退避等重试。
   */
  it('分类未完成不阻塞收录，题目已可见且状态自洽', async () => {
    const { token, childId } = await setup()
    const { reportId, frameIds } = await seedGradingReport(childId, [
      { result: 'WRONG', question: 'zzz qqq', studentAnswer: '?' },
    ])

    const created = await createCollection(token, childId, [reportSource(reportId, frameIds[0])])
    const finished = await waitForCollection(token, childId, created.body.collectionId)
    expect(finished.items[0].status).toBe('COLLECTED')

    const list = await request(`/children/${childId}/mistakes`, { token })
    const item = list.body.items.find((row) => row.mistakeId === finished.items[0].mistakeId)
    // 没分类就没有知识点，反之亦然：两个字段不能互相矛盾
    expect(item.knowledgePoint === null).toBe(item.classificationStatus !== 'CLASSIFIED')
  })

  it('认不出落终态不丢题：题目留在库里，原因可查且不再排重试', async () => {
    const { token, childId } = await setup()
    // 题干里没有任何骨架树命中项，分类器给不出结论
    const { reportId, frameIds } = await seedGradingReport(childId, [
      { result: 'WRONG', question: 'zzz qqq', studentAnswer: '?' },
    ])

    const created = await createCollection(token, childId, [reportSource(reportId, frameIds[0])])
    const finished = await waitForCollection(token, childId, created.body.collectionId)
    const mistakeId = finished.items[0].mistakeId

    // 「分类器认不出」这个结论由 worker 单测负责（stub port，确定性）；集成层自己把
    // 终态造出来，不赌开发机跑的是哪个分类器、也不烧真模型额度，更不等全局队列。
    // 在途任务的完成/失败回写都按 classificationStatus='PENDING' 匹配，不会覆盖终态。
    await seedUnclassified(mistakeId)

    // 查询侧必须读库里的真状态：认不出显示为认不出，而不是「排队中」（曾经的隐性缺陷）
    const detail = await request(`/children/${childId}/mistakes/${mistakeId}`, { token })
    expect(detail.status).toBe(200)
    expect(detail.body.question).toBe('zzz qqq')
    expect(detail.body.status).toBe('ACTIVE')
    expect(detail.body.classificationStatus).toBe('UNCLASSIFIED')
    expect(detail.body.knowledgePoint).toBeNull()
    // 终态不留「下次重试时间」：认不出是结论，不是故障，不该白烧额度
    const row = await mistakeDb.mistakeEntry.findUnique({ where: { id: mistakeId } })
    expect(row.classificationReason).toBeTruthy()
    expect(row.classificationNextAt).toBeNull()
  })

  it('重分类接口把认不出的题放回队列，不依赖真实模型额度', async () => {
    const { token, childId } = await setup()
    const { reportId, frameIds } = await seedGradingReport(childId, [
      { result: 'WRONG', question: 'zzz qqq', studentAnswer: '?' },
    ])
    const created = await createCollection(token, childId, [reportSource(reportId, frameIds[0])])
    const finished = await waitForCollection(token, childId, created.body.collectionId)
    const mistakeId = finished.items[0].mistakeId
    await seedUnclassified(mistakeId)

    // 骨架扩充/换模型后的运维入口：只动这个孩子
    const requeued = await fetch(`${process.env.MISTAKE_URL ?? 'http://localhost:3004'}/internal/mistakes/reclassify`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-internal-token': process.env.INTERNAL_TOKEN ?? 'dev-internal-change-me',
      },
      body: JSON.stringify({ childId }),
    })
    expect(requeued.status).toBe(200)
    const requeuedBody = await requeued.json()
    expect(requeuedBody.requeued).toBeGreaterThanOrEqual(1)

    // 此处只验证运维入口；worker 领取及额度退避由隔离模型的单测验证，避免测试消耗真实额度。
    const rerun = await mistakeDb.mistakeEntry.findUniqueOrThrow({ where: { id: mistakeId } })
    expect(['PENDING', 'CLASSIFIED', 'UNCLASSIFIED']).toContain(rerun.classificationStatus)
  })
})

describe('AC-052 去重与管理范围', () => {
  it('同来源重复收录返回已存在且不新增副本', async () => {
    const { token, childId } = await setup()
    const { reportId, frameIds } = await seedGradingReport(childId)

    const first = await createCollection(token, childId, [reportSource(reportId, frameIds[0])])
    const firstDone = await waitForCollection(token, childId, first.body.collectionId)
    const mistakeId = firstDone.items[0].mistakeId

    const second = await createCollection(token, childId, [reportSource(reportId, frameIds[0])])
    const secondDone = await waitForCollection(token, childId, second.body.collectionId)
    expect(secondDone.items[0].status).toBe('DUPLICATE')
    expect(secondDone.items[0].mistakeId).toBe(mistakeId)

    const detail = await request(`/children/${childId}/mistakes/${mistakeId}`, { token })
    // 重复收录不新增来源，也不新增副本
    expect(detail.body.sources).toHaveLength(1)
    const list = await request(`/children/${childId}/mistakes`, { token })
    expect(list.body.items).toHaveLength(1)
  })

  it('跨照片同题去重：不同来源指向同一道错题', async () => {
    const { token, childId } = await setup()
    const first = await seedGradingReport(childId, [
      { result: 'WRONG', question: '1. 12 × 8 = ▢', studentAnswer: '86' },
    ])
    const second = await seedGradingReport(childId, [
      // 题号与空白不同，题意相同：规范化后应命中同一指纹
      { result: 'WRONG', question: '12×8=▢', studentAnswer: '96' },
    ])

    const firstDone = await waitForCollection(
      token,
      childId,
      (await createCollection(token, childId, [reportSource(first.reportId, first.frameIds[0])])).body.collectionId,
    )
    const secondDone = await waitForCollection(
      token,
      childId,
      (await createCollection(token, childId, [reportSource(second.reportId, second.frameIds[0])])).body.collectionId,
    )

    expect(secondDone.items[0].status).toBe('DUPLICATE')
    expect(secondDone.items[0].mistakeId).toBe(firstDone.items[0].mistakeId)

    const detail = await request(`/children/${childId}/mistakes/${firstDone.items[0].mistakeId}`, { token })
    expect(detail.body.sources).toHaveLength(2)
  })

  it('同知识点不同题不合并', async () => {
    const { token, childId } = await setup()
    const { reportId, frameIds } = await seedGradingReport(childId, [
      { result: 'WRONG', question: '12 × 8 = ▢', studentAnswer: '86' },
      { result: 'WRONG', question: '12 × 9 = ▢', studentAnswer: '98' },
    ])

    const created = await createCollection(token, childId, [
      reportSource(reportId, frameIds[0]),
      reportSource(reportId, frameIds[1]),
    ])
    const finished = await waitForCollection(token, childId, created.body.collectionId)
    expect(finished.items.map((item) => item.status)).toEqual(['COLLECTED', 'COLLECTED'])
    expect(new Set(finished.items.map((item) => item.mistakeId)).size).toBe(2)
  })

  it('并发重复收录同一道题只产生一条错题', async () => {
    const { token, childId } = await setup()
    // 三道同题不同来源，同时提交：走咨询锁串行化，后到的应识别为重复
    const seeds = await Promise.all([
      seedGradingReport(childId, [{ result: 'WRONG', question: '24 × 5 = ▢', studentAnswer: '100' }]),
      seedGradingReport(childId, [{ result: 'WRONG', question: '24×5=▢', studentAnswer: '110' }]),
      seedGradingReport(childId, [{ result: 'WRONG', question: '3. 24 × 5 = ▢', studentAnswer: '120' }]),
    ])
    const done = await Promise.all(
      seeds.map(async (seed) =>
        waitForCollection(
          token,
          childId,
          (await createCollection(token, childId, [reportSource(seed.reportId, seed.frameIds[0])])).body
            .collectionId,
        ),
      ),
    )

    const statuses = done.map((result) => result.items[0].status).sort()
    expect(statuses).toEqual(['COLLECTED', 'DUPLICATE', 'DUPLICATE'])
    expect(new Set(done.map((result) => result.items[0].mistakeId)).size).toBe(1)

    const list = await request(`/children/${childId}/mistakes`, { token })
    expect(list.body.items).toHaveLength(1)
  })

  it('不同孩子同一道题各自保留', async () => {
    const { token, childId } = await setup()
    const secondChild = await makeChild(token, '同一账号第二个孩子')
    const a = await seedGradingReport(childId, [{ result: 'WRONG', question: '24 × 5 = ▢', studentAnswer: '100' }])
    const b = await seedGradingReport(secondChild, [
      { result: 'WRONG', question: '24 × 5 = ▢', studentAnswer: '100' },
    ])

    const first = await waitForCollection(
      token,
      childId,
      (await createCollection(token, childId, [reportSource(a.reportId, a.frameIds[0])])).body.collectionId,
    )
    const second = await waitForCollection(
      token,
      secondChild,
      (await createCollection(token, secondChild, [reportSource(b.reportId, b.frameIds[0])])).body.collectionId,
    )

    expect(first.items[0].status).toBe('COLLECTED')
    expect(second.items[0].status).toBe('COLLECTED')
    expect(first.items[0].mistakeId).not.toBe(second.items[0].mistakeId)
  })

  it('不提供手动删除入口', async () => {
    const { token, childId } = await setup()
    const { reportId, frameIds } = await seedGradingReport(childId)
    const finished = await waitForCollection(
      token,
      childId,
      (await createCollection(token, childId, [reportSource(reportId, frameIds[0])])).body.collectionId,
    )
    const removed = await request(`/children/${childId}/mistakes/${finished.items[0].mistakeId}`, {
      token,
      method: 'DELETE',
    })
    expect(removed.status).toBe(404)
  })
})

describe('AC-006 不会做的题也能收录', () => {
  it('拍题来源无需先批改为错即可收录', async () => {
    const { token, childId } = await setup()
    const photo = await uploadMistakePhoto(token, childId)
    expect(photo.status).toBe(201)

    const created = await createCollection(token, childId, [
      {
        clientItemId: 'photo-1',
        source: {
          type: 'DIRECT_PHOTO',
          photoId: photo.body.photoId,
          confirmed: { question: '15 × 4 = ▢', studentAnswer: null },
        },
      },
    ])
    const finished = await waitForCollection(token, childId, created.body.collectionId)
    expect(finished.items[0].status).toBe('COLLECTED')

    const detail = await request(`/children/${childId}/mistakes/${finished.items[0].mistakeId}`, { token })
    expect(detail.body.sources[0].sourceRef.type).toBe('DIRECT_PHOTO')
    // 拍题只识别题干与作答，没批改证据就不编错因。
    expect(detail.body.errorReason).toBeNull()
    const entry = await mistakeDb.mistakeEntry.findUniqueOrThrow({ where: { id: finished.items[0].mistakeId } })
    expect(entry.diagramAssessmentStatus).toBe('UNKNOWN')
    // 不伪造批改来源
    expect(detail.body.sources[0].sourceRef.reportId).toBeUndefined()
  })

  it('拍照收录保存孩子确认的含图标记，并参与同题去重', async () => {
    const { token, childId } = await setup()
    const question = '如图，求阴影面积'
    const photoWithDiagram = await uploadMistakePhoto(token, childId)
    const photoWithoutDiagram = await uploadMistakePhoto(token, childId)
    const collectPhoto = async (photoId, hasDiagram, clientItemId) => {
      const created = await createCollection(token, childId, [{
        clientItemId,
        source: {
          type: 'DIRECT_PHOTO',
          photoId,
          confirmed: { question, subject: 'MATH', hasDiagram },
        },
      }])
      const finished = await waitForCollection(token, childId, created.body.collectionId)
      expect(finished.items[0].status).toBe('COLLECTED')
      const detail = await request(`/children/${childId}/mistakes/${finished.items[0].mistakeId}`, { token })
      expect(detail.status).toBe(200)
      expect(detail.body.hasDiagram).toBe(hasDiagram)
      const entry = await mistakeDb.mistakeEntry.findUniqueOrThrow({ where: { id: finished.items[0].mistakeId } })
      expect(entry.diagramAssessmentStatus).toBe('CONFIRMED')
      return finished.items[0].mistakeId
    }

    const withDiagram = await collectPhoto(photoWithDiagram.body.photoId, true, 'with-diagram')
    const withoutDiagram = await collectPhoto(photoWithoutDiagram.body.photoId, false, 'without-diagram')
    expect(withDiagram).not.toBe(withoutDiagram)
  })

  it('同题干同照片重复收录仍去重，不因含图跨照片合并', async () => {
    const { token, childId } = await setup()
    const question = '如图，求阴影面积'
    const first = await uploadMistakePhoto(token, childId)
    const second = await uploadMistakePhoto(token, childId)
    const collect = async (photoId, clientItemId) => {
      const created = await createCollection(token, childId, [{
        clientItemId,
        source: { type: 'DIRECT_PHOTO', photoId, confirmed: { question, subject: 'MATH', hasDiagram: true } },
      }])
      const finished = await waitForCollection(token, childId, created.body.collectionId)
      return finished.items[0]
    }
    const firstItem = await collect(first.body.photoId, 'first')
    const secondItem = await collect(second.body.photoId, 'second')
    expect(firstItem.status).toBe('COLLECTED')
    expect(secondItem.status).toBe('COLLECTED')
    expect(secondItem.mistakeId).not.toBe(firstItem.mistakeId)
  })

  it('别人的照片不能作为自己的来源', async () => {
    const { token, childId } = await setup()
    const otherToken = await makeAccount('s5a-other')
    const otherChild = await makeChild(otherToken, '别的孩子')
    const photo = await uploadMistakePhoto(otherToken, otherChild)

    const created = await createCollection(token, childId, [
      {
        clientItemId: 'photo-x',
        source: {
          type: 'DIRECT_PHOTO',
          photoId: photo.body.photoId,
          confirmed: { question: '15 × 4 = ▢', studentAnswer: null },
        },
      },
    ])
    const finished = await waitForCollection(token, childId, created.body.collectionId)
    expect(finished.items[0].status).toBe('REJECTED')
    expect(finished.items[0].errorCode).toBe('MISTAKE_SOURCE_NOT_FOUND')
  })
})

describe('幂等与重试', () => {
  it('同 key 同参返回同一收录操作', async () => {
    const { token, childId } = await setup()
    const { reportId, frameIds } = await seedGradingReport(childId)
    const key = randomUUID()
    const item = { clientItemId: 'same', source: { type: 'GRADING_REPORT', reportId, frameId: frameIds[0], expectedRevision: 1 } }

    const first = await createCollection(token, childId, [item], key)
    const second = await createCollection(token, childId, [item], key)
    expect(first.status).toBe(201)
    expect(second.body.collectionId).toBe(first.body.collectionId)
  })

  it('同 key 异参 409', async () => {
    const { token, childId } = await setup()
    const { reportId, frameIds } = await seedGradingReport(childId)
    const key = randomUUID()
    await createCollection(token, childId, [reportSource(reportId, frameIds[0])], key)
    const conflict = await createCollection(token, childId, [reportSource(reportId, frameIds[1])], key)
    expect(conflict.status).toBe(409)
    expect(conflict.body.type).toBe('MISTAKE_IDEMPOTENCY_CONFLICT')
  })

  it('缺少幂等键被拒绝', async () => {
    const { token, childId } = await setup()
    const { reportId, frameIds } = await seedGradingReport(childId)
    const missing = await request(`/children/${childId}/mistake-collections`, {
      token,
      method: 'POST',
      body: { items: [reportSource(reportId, frameIds[0])] },
    })
    expect(missing.status).toBe(400)
    expect(missing.body.type).toBe('MISTAKE_IDEMPOTENCY_KEY_REQUIRED')
  })

  it('并发同 key 只建一份收录操作', async () => {
    const { token, childId } = await setup()
    const { reportId, frameIds } = await seedGradingReport(childId)
    const key = randomUUID()
    const item = { clientItemId: 'race', source: { type: 'GRADING_REPORT', reportId, frameId: frameIds[0], expectedRevision: 1 } }
    const results = await Promise.all(
      Array.from({ length: 3 }, () => createCollection(token, childId, [item], key)),
    )
    const ids = new Set(results.map((result) => result.body.collectionId))
    expect(ids.size).toBe(1)
  })

  it('逐题部分失败不拖垮其余项', async () => {
    const { token, childId } = await setup()
    const { reportId, frameIds } = await seedGradingReport(childId)
    const validItem = reportSource(reportId, frameIds[0])
    const missingItem = reportSource(reportId, 'frm_missing', 1)
    const created = await createCollection(token, childId, [validItem, missingItem])
    const finished = await waitForCollection(token, childId, created.body.collectionId)
    expect(finished.items.find((item) => item.clientItemId === validItem.clientItemId)?.status).toBe('COLLECTED')
    expect(finished.items.find((item) => item.clientItemId === missingItem.clientItemId)?.status).toBe('REJECTED')
  })
})

describe('数据隔离与查询', () => {
  it('别的账号看不到、也打不开别人的错题', async () => {
    const { token, childId } = await setup()
    const { reportId, frameIds } = await seedGradingReport(childId)
    const finished = await waitForCollection(
      token,
      childId,
      (await createCollection(token, childId, [reportSource(reportId, frameIds[0])])).body.collectionId,
    )
    const mistakeId = finished.items[0].mistakeId

    // 同账号别的孩子：404，不暴露存在性
    const otherChild = await makeChild(token, '同账号另一个孩子')

    const otherList = await request(`/children/${otherChild}/mistakes`, { token })
    expect(otherList.body.items).toHaveLength(0)
    const otherDetail = await request(`/children/${otherChild}/mistakes/${mistakeId}`, { token })
    expect(otherDetail.status).toBe(404)

    // 另一个账号：网关直接 403
    const foreignToken = await makeAccount('s5a-foreign')
    const forbidden = await request(`/children/${childId}/mistakes`, { token: foreignToken })
    expect(forbidden.status).toBe(403)
    expect(forbidden.body.type).toBe('ACCOUNT_CHILD_NOT_OWNED')
  })

  it('换机登录同一账号同一孩子能查回已保存记录', async () => {
    const { username, token } = await makeAccountWithCredentials('s5a-device')
    const childId = await makeChild(token, '换机测试')
    const { reportId, frameIds } = await seedGradingReport(childId)
    await waitForCollection(
      token,
      childId,
      (await createCollection(token, childId, [reportSource(reportId, frameIds[0])])).body.collectionId,
    )

    // 另一台设备重新登录，看到的错题一致
    const secondDeviceToken = await login(username)
    const again = await request(`/children/${childId}/mistakes`, { token: secondDeviceToken })
    expect(again.body.items).toHaveLength(1)
  })

  it('按学科筛选与稳定分页', async () => {
    const { token, childId } = await setup()
    for (let index = 0; index < 3; index += 1) {
      const { reportId, frameIds } = await seedGradingReport(childId, [
        { result: 'WRONG', question: `${index + 2} × 8 = ▢`, studentAnswer: '错' },
      ])
      await waitForCollection(
        token,
        childId,
        (await createCollection(token, childId, [reportSource(reportId, frameIds[0])])).body.collectionId,
      )
    }

    const math = await request(`/children/${childId}/mistakes?subject=MATH&limit=2`, { token })
    expect(math.body.items).toHaveLength(2)
    expect(math.body.nextCursor).toBeTruthy()

    const english = await request(`/children/${childId}/mistakes?subject=ENGLISH`, { token })
    expect(english.body.items).toHaveLength(0)

    // 第二页不重复第一页
    const next = await request(
      `/children/${childId}/mistakes?subject=MATH&limit=2&cursor=${encodeURIComponent(math.body.nextCursor)}`,
      { token },
    )
    const firstIds = math.body.items.map((item) => item.mistakeId)
    const nextIds = next.body.items.map((item) => item.mistakeId)
    expect(nextIds.some((id) => firstIds.includes(id))).toBe(false)
    expect(nextIds.length + firstIds.length).toBe(3)
  })
})

describe('后台恢复', () => {
  it('进程中断后未完成的操作能被重新领取处理', async () => {
    const { token, childId } = await setup()
    const { reportId, frameIds } = await seedGradingReport(childId)
    const item = reportSource(reportId, frameIds[0])
    const key = randomUUID()

    // 造一个「已创建但未被处理」的操作：模拟提交后进程崩溃
    const created = await createCollection(token, childId, [item], key)

    await mistakeDb.mistakeCollectionItem.updateMany({
      where: { collectionId: created.body.collectionId },
      data: { status: 'PROCESSING', mistakeId: null, errorCode: null },
    })
    await mistakeDb.mistakeSource.deleteMany({ where: { childId } })
    await mistakeDb.mistakeEntry.deleteMany({ where: { childId } })
    // 领取时间置于超时之前，轮询应能重新领取
    await mistakeDb.mistakeCollection.update({
      where: { id: created.body.collectionId },
      data: { status: 'PROCESSING', claimedAt: new Date(Date.now() - 120_000) },
    })

    // 轮询间隔 5s，给足时间
    const finished = await waitForCollection(token, childId, created.body.collectionId, 20_000)
    expect(finished.items[0].status).toBe('COLLECTED')
  }, 30_000)
})
