/**
 * S4 C 小步集成验收：题框调整与申诉创建的对外契约。
 * 走真实网关 + 真实数据库；报告直接置为完成态并造题框（不经建报告接口，
 * 避开处理进程的并发抢抢，详见 completedReport 的注释），
 * 因为调框/申诉的前置条件是「报告已批改完成」。
 */
import { describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import { db, makeAccount, makeChild, uploadImage } from './support.mjs'

/**
 * 造一份「已完成」的报告：3 题（对 / 错 / 待确认）。
 *
 * 报告直接写库、不走建报告接口：门禁栈开着处理进程（GRADING_WORKER_ENABLED=true），
 * 经接口创建的报告会立刻被 worker 领取并自行写入同名题框，与本夹具的题框在
 * (reportId, frameIndex) 上撞唯一约束（曾表现为门禁偶发失败）。claimedAt 置为当前时间
 * 同样挡住重复领取，与 test/pipeline-seed.ts 的造数范式一致。
 */
const completedReport = async () => {
  const token = await makeAccount('s4c')
  const childId = await makeChild(token, '调框测试')
  const image = await uploadImage(token, childId)
  // 图片 id 唯一：新图必然对应全新报告，不会被既有报告复用。
  const reportId = `rep_${randomUUID().replaceAll('-', '').slice(0, 20)}`
  await db.gradingReport.create({
    data: {
      id: reportId,
      childId,
      imageId: image.body.imageId,
      subject: 'MATH',
      status: 'COMPLETED',
      claimOwner: 'test-fixture',
      claimedAt: new Date(),
    },
  })
  const frames = [
    { result: 'CORRECT', question: '3/4 + 1/4 = ▢', studentAnswer: '1' },
    { result: 'WRONG', question: '12 × 8 = ▢', studentAnswer: '86' },
    { result: 'UNDETERMINED', question: '5/6 + 1/6 = ▢', studentAnswer: '涂改' },
  ]
  const frameIds = []
  for (const [index, frame] of frames.entries()) {
    const id = `frm_${randomUUID().replaceAll('-', '').slice(0, 20)}`
    await db.questionFrame.create({
      data: {
        id,
        reportId,
        childId,
        frameIndex: index,
        bboxX: 6,
        bboxY: 8 + index * 24,
        bboxWidth: 88,
        bboxHeight: 14,
        question: frame.question,
        studentAnswer: frame.studentAnswer,
        result: frame.result,
        explanation: '解析',
        confidence: 0.9,
      },
    })
    frameIds.push(id)
  }
  return { token, childId, reportId, frameIds, imageId: image.body.imageId }
}

const patchFrame = (token, childId, reportId, frameId, body) =>
  request(token, 'PATCH', `/children/${childId}/grading-reports/${reportId}/frames/${frameId}`, body)

const postAppeal = (token, childId, reportId, frameId, body) =>
  request(token, 'POST', `/children/${childId}/grading-reports/${reportId}/frames/${frameId}/appeals`, body)

async function request(token, method, path, body) {
  const response = await fetch(`${process.env.GATEWAY_URL ?? 'http://localhost:3000'}/api/v1${path}`, {
    method,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  })
  return { status: response.status, body: await response.json() }
}

const inBox = { x: 6, y: 40, width: 88, height: 20 }

describe('题框调整', () => {
  it('调整成功：版本 +1、该题转处理中、报告回到处理中并留下快照', async () => {
    const { token, childId, reportId, frameIds } = await completedReport()
    const result = await patchFrame(token, childId, reportId, frameIds[1], {
      bbox: inBox,
      expectedRevision: 1,
    })

    expect(result.status).toBe(200)
    expect(result.body.revision).toBe(2)
    expect(result.body.result).toBe('PENDING')
    expect(result.body.reportStatus).toBe('PROCESSING')

    const frame = await db.questionFrame.findUnique({ where: { id: frameIds[1] } })
    expect(frame.revision).toBe(2)
    expect(frame.bboxY).toBeCloseTo(40)
    const report = await db.gradingReport.findUnique({ where: { id: reportId } })
    expect(report.recheckFrameId).toBe(frameIds[1])
    const snapshot = await db.questionFrameRevision.findFirst({ where: { frameId: frameIds[1] } })
    expect(snapshot.source).toBe('ADJUST')
    expect(snapshot.result).toBe('WRONG')
  })

  it('旧版本写入被拒绝', async () => {
    const { token, childId, reportId, frameIds } = await completedReport()
    await patchFrame(token, childId, reportId, frameIds[1], { bbox: inBox, expectedRevision: 1 })
    const again = await patchFrame(token, childId, reportId, frameIds[1], {
      bbox: inBox,
      expectedRevision: 1,
    })
    expect(again.status).toBe(409)
    expect(again.body.type).toBe('GRADING_REVISION_CONFLICT')
  })

  it('越界或过小的框被拒绝', async () => {
    const { token, childId, reportId, frameIds } = await completedReport()
    const outside = await patchFrame(token, childId, reportId, frameIds[0], {
      bbox: { x: 90, y: 10, width: 40, height: 20 },
      expectedRevision: 1,
    })
    expect(outside.status).toBe(400)
    expect(outside.body.type).toBe('GRADING_BOX_INVALID')

    const tiny = await patchFrame(token, childId, reportId, frameIds[0], {
      bbox: { x: 10, y: 10, width: 1, height: 1 },
      expectedRevision: 1,
    })
    expect(tiny.status).toBe(400)
  })

  it('别人的报告不可调框', async () => {
    const { reportId, frameIds } = await completedReport()
    const otherToken = await makeAccount('s4c-other')
    const otherChild = await makeChild(otherToken, '别的孩子')
    const result = await patchFrame(otherToken, otherChild, reportId, frameIds[0], {
      bbox: inBox,
      expectedRevision: 1,
    })
    expect(result.status).toBe(404)
  })

  it('正在申诉的题不能调框，处理中的报告也不能调框', async () => {
    const { token, childId, reportId, frameIds } = await completedReport()
    await db.questionFrame.update({ where: { id: frameIds[1] }, data: { appealStatus: 'APPEALING' } })
    const appealing = await patchFrame(token, childId, reportId, frameIds[1], {
      bbox: inBox,
      expectedRevision: 1,
    })
    expect(appealing.status).toBe(409)
    expect(appealing.body.type).toBe('GRADING_FRAME_APPEALING')

    await db.gradingReport.update({ where: { id: reportId }, data: { status: 'PROCESSING' } })
    const processing = await patchFrame(token, childId, reportId, frameIds[0], {
      bbox: inBox,
      expectedRevision: 1,
    })
    expect(processing.status).toBe(409)
    expect(processing.body.type).toBe('GRADING_REPORT_NOT_COMPLETED')
  })
})

describe('申诉创建', () => {
  it('申诉成功：返回申诉中并置该题为复核中', async () => {
    const { token, childId, reportId, frameIds } = await completedReport()
    const result = await postAppeal(token, childId, reportId, frameIds[1], {
      note: '孩子写的是 96，我看原图是 6 不是 8',
      expectedRevision: 1,
    })
    expect(result.status).toBe(201)
    expect(result.body.status).toBe('APPEALING')

    const frame = await db.questionFrame.findUnique({ where: { id: frameIds[1] } })
    expect(frame.appealStatus).toBe('APPEALING')
    const appeal = await db.gradingAppeal.findFirst({ where: { frameId: frameIds[1] } })
    expect(appeal.previousResult).toBe('WRONG')
  })

  it('判对的题不能申诉', async () => {
    const { token, childId, reportId, frameIds } = await completedReport()
    const result = await postAppeal(token, childId, reportId, frameIds[0], {
      note: '想起诉',
      expectedRevision: 1,
    })
    expect(result.status).toBe(409)
    expect(result.body.type).toBe('GRADING_FRAME_NOT_APPEALABLE')
  })

  it('没有新信息时不重复复核', async () => {
    const { token, childId, reportId, frameIds } = await completedReport()
    const body = { note: '答案应该是 96', expectedRevision: 1 }
    const first = await postAppeal(token, childId, reportId, frameIds[1], body)
    expect(first.status).toBe(201)

    // 模拟复核已结束，允许再次申诉，但输入完全相同应被拒。
    await db.questionFrame.update({ where: { id: frameIds[1] }, data: { appealStatus: 'UPHELD' } })
    const second = await postAppeal(token, childId, reportId, frameIds[1], body)
    expect(second.status).toBe(409)
    expect(second.body.type).toBe('GRADING_APPEAL_NO_NEW_INFO')
  })

  it('说明过长被拒绝，补图必须是自己的图', async () => {
    const { token, childId, reportId, frameIds } = await completedReport()
    const tooLong = await postAppeal(token, childId, reportId, frameIds[1], {
      note: '啊'.repeat(501),
      expectedRevision: 1,
    })
    expect(tooLong.status).toBe(400)
    expect(tooLong.body.type).toBe('GRADING_APPEAL_NOTE_TOO_LONG')

    const otherToken = await makeAccount('s4c-img')
    const otherChild = await makeChild(otherToken, '别人家')
    const stolen = await uploadImage(otherToken, otherChild)
    const foreign = await postAppeal(token, childId, reportId, frameIds[1], {
      note: '补了一张图',
      supplementaryImageId: stolen.body.imageId,
      expectedRevision: 1,
    })
    expect(foreign.status).toBe(404)
  })
})

/**
 * S5 P 小步裁决（D1）：`canCollect` 必须按产品拍板 6 与 AC-057 放宽到 UPHELD。
 * 这一组是 S4 对 S5 的交接契约，S5 的入库资格判定以此为准。
 */
describe('AC-057 入库资格 canCollect', () => {
  const readFrames = async (token, childId, reportId) => {
    const response = await fetch(
      `${process.env.GATEWAY_URL ?? 'http://localhost:3000'}/api/v1/children/${childId}/grading-reports/${reportId}`,
      { headers: { authorization: `Bearer ${token}` } },
    )
    expect(response.status).toBe(200)
    const body = await response.json()
    return body.frames
  }

  const setFrame = (frameId, data) => db.questionFrame.update({ where: { id: frameId }, data })

  it('初判为错可收录，申诉中不可收录', async () => {
    const { token, childId, reportId, frameIds } = await completedReport()

    let frames = await readFrames(token, childId, reportId)
    expect(frames.find((frame) => frame.frameId === frameIds[1]).canCollect).toBe(true)

    await setFrame(frameIds[1], { appealStatus: 'APPEALING' })
    frames = await readFrames(token, childId, reportId)
    expect(frames.find((frame) => frame.frameId === frameIds[1]).canCollect).toBe(false)
  })

  it('维持原判后恢复可选收录', async () => {
    const { token, childId, reportId, frameIds } = await completedReport()
    await setFrame(frameIds[1], { result: 'WRONG', appealStatus: 'UPHELD' })

    const frames = await readFrames(token, childId, reportId)
    expect(frames.find((frame) => frame.frameId === frameIds[1]).canCollect).toBe(true)
  })

  it('改判正确与待确认都不可收录', async () => {
    const { token, childId, reportId, frameIds } = await completedReport()

    await setFrame(frameIds[1], { result: 'CORRECT', appealStatus: 'OVERTURNED' })
    let frames = await readFrames(token, childId, reportId)
    expect(frames.find((frame) => frame.frameId === frameIds[1]).canCollect).toBe(false)

    await setFrame(frameIds[2], { result: 'UNDETERMINED', appealStatus: 'UNDETERMINED' })
    frames = await readFrames(token, childId, reportId)
    expect(frames.find((frame) => frame.frameId === frameIds[2]).canCollect).toBe(false)
  })
})
