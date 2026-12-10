/**
 * C 小步处理侧：调框重检与申诉复核三分支。
 * 真库 + 受控替身端口，不碰真实供应商；事件用内存收集代替 MQ。
 */
import { beforeAll, describe, expect, it } from 'vitest'
import { loadEnv } from '@server/http'
import { PrismaClient } from '../src/generated/client/index.js'
import { AppealWorker } from '../src/appeals/appeal-worker.service.js'
import { hashInput } from '../src/appeals/appeals.service.js'
import { RecheckService } from '../src/frames/recheck.service.js'
import { GradingProviderError } from '../src/pipeline/ports.js'
import { fakeStages, options } from './pipeline-fixtures.js'
import { claimOf, seedReport } from './pipeline-seed.js'
import type { Seeded } from './pipeline-seed.js'

loadEnv()
const db = new PrismaClient()

/**
 * 先把上次运行遗留的「复核中」申诉收尾。
 * 领取按创建时间先到先得，残留记录会被优先领走，导致用例认错申诉。
 */
beforeAll(async () => {
  await db.gradingAppeal.updateMany({
    where: { status: 'APPEALING' },
    data: { status: 'UPHELD', resolvedAt: new Date(), claimOwner: null, claimedAt: null },
  })
})

/** 每题 id 按报告派生：固定 id 会在多次运行间撞主键。 */
const frameIdOf = (seed: Seeded, index: number) => `frm_${seed.reportId}_${index}`

/** 把 seedReport 造的报告改成「已完成 + 三题」，并置为重检这一题。 */
async function seedCompleted(seed: Seeded, recheckFrameId: string | null = null) {
  await db.gradingReport.update({
    where: { id: seed.reportId },
    data: { status: 'COMPLETED', claimOwner: null, claimedAt: null, recheckFrameId },
  })
  const rows = [
    { result: 'CORRECT', studentAnswer: '1' },
    { result: 'WRONG', studentAnswer: '86' },
    { result: 'UNDETERMINED', studentAnswer: '涂改' },
  ]
  for (const [index, row] of rows.entries()) {
    await db.questionFrame.create({
      data: {
        id: frameIdOf(seed, index),
        reportId: seed.reportId,
        childId: seed.childId,
        frameIndex: index,
        bboxX: 6,
        bboxY: 8 + index * 24,
        bboxWidth: 88,
        bboxHeight: 14,
        question: '12 × 8 = ▢',
        studentAnswer: row.studentAnswer,
        result: row.result,
        explanation: '解析',
        confidence: 0.9,
      },
    })
  }
}

/** 重检时把报告重新置为「处理中 + 已领取」。 */
async function claimForRecheck(seed: Seeded) {
  await db.gradingReport.update({
    where: { id: seed.reportId },
    data: {
      status: 'PROCESSING',
      claimOwner: 'worker-a',
      claimedAt: new Date(),
      recheckFrameId: frameIdOf(seed, 1),
    },
  })
}

const recheckService = (seed: Seeded, stages = fakeStages()) =>
  new RecheckService(db, seed.storage, stages, options)

describe('调框重检', () => {
  it('只重判这一题，其他题与整页图不变', async () => {
    const seed = await seedReport(db)
    await seedCompleted(seed, frameIdOf(seed, 1))
    await claimForRecheck(seed)

    const published: unknown[] = []
    const outcome = await recheckService(seed).run(claimOf(seed), {
      publish: async (input) => {
        published.push(input)
      },
    })

    expect(outcome).toBe('COMPLETED')
    const report = await db.gradingReport.findUnique({
      where: { id: seed.reportId },
      include: { frames: { orderBy: { frameIndex: 'asc' } } },
    })
    expect(report.status).toBe('COMPLETED')
    expect(report.recheckFrameId).toBe(null)
    expect(report.frames[1]!.result).toBe('CORRECT') // 替身单题重判返回正确
    expect(report.frames[0]!.result).toBe('CORRECT') // 其他题保持原结论
    expect(report.frames[2]!.result).toBe('UNDETERMINED')
    expect(published).toHaveLength(1)
  })

  it('重检失败时保留原判定，报告仍可用', async () => {
    const seed = await seedReport(db)
    await seedCompleted(seed, frameIdOf(seed, 1))
    await claimForRecheck(seed)
    // 先写一版调框快照，模拟 adjust 已经存过原判定。
    await db.questionFrameRevision.create({
      data: {
        id: `rev_${seed.reportId}`,
        frameId: frameIdOf(seed, 1),
        reportId: seed.reportId,
        childId: seed.childId,
        revision: 1,
        bboxX: 6,
        bboxY: 32,
        bboxWidth: 88,
        bboxHeight: 14,
        result: 'WRONG',
        explanation: '原判定：计算结果不对',
        source: 'ADJUST',
      },
    })

    const failing = fakeStages({
      grader: {
        async grade() {
          throw new GradingProviderError('BAD_RESPONSE', '模型输出不是 JSON')
        },
      },
    })
    const outcome = await recheckService(seed, failing).run(claimOf(seed), { publish: async () => {} })

    expect(outcome).toBe('COMPLETED')
    const frame = await db.questionFrame.findUnique({ where: { id: frameIdOf(seed, 1) } })
    expect(frame.result).toBe('WRONG')
    expect(frame.explanation).toContain('已保留原判定')
    const report = await db.gradingReport.findUnique({ where: { id: seed.reportId } })
    expect(report.status).toBe('COMPLETED')
    expect(report.recheckFrameId).toBe(null)
  })
})

/** 造一条待复核的申诉。 */
async function seedAppeal(seed: Seeded, previousResult = 'WRONG', note: string | null = '答案应为 96') {
  await seedCompleted(seed)
  await db.questionFrame.update({
    where: { id: frameIdOf(seed, 1) },
    data: { appealStatus: 'APPEALING', result: previousResult },
  })
  const appealId = `apl_${seed.reportId}`
  await db.gradingAppeal.create({
    data: {
      id: appealId,
      childId: seed.childId,
      frameId: frameIdOf(seed, 1),
      reportId: seed.reportId,
      note,
      status: 'APPEALING',
      previousResult,
      revision: 1,
      inputHash: hashInput(note, null),
    },
  })
  return appealId
}

const workerOf = (seed: Seeded, stages = fakeStages()) => {
  const events: { eventType: string }[] = []
  const worker = new AppealWorker(db, seed.storage, stages, options, {
    publish: async (event: { eventType: string }) => {
      events.push(event)
    },
  } as never)
  return { worker, events }
}

const gradedAs = (
  result: 'CORRECT' | 'WRONG' | 'UNDETERMINED',
  explanation: string,
  studentAnswer = '96',
) =>
  fakeStages({
    grader: {
      async grade({ frames }) {
        return {
          subject: 'MATH',
          frames: frames.map((frame) => ({

          frameId: frame.frameId,
          question: '12 × 8 = ▢',
          studentAnswer,
          result,
          explanation,
          errorReason: null,
          knowledgePointName: '乘法',
          confidence: 0.93,
          })),
        }
      },
    },
  })

describe('申诉复核三分支', () => {
  it('改判正确：题转正确并额外发改判事件', async () => {
    const seed = await seedReport(db)
    await seedAppeal(seed)
    const { worker, events } = workerOf(seed, gradedAs('CORRECT', '原图是 96，孩子写对了'))

    const claim = await worker.claimNext()
    expect(claim?.appealId).toBe(`apl_${seed.reportId}`)
    expect(await worker.review(claim!)).toBe('OVERTURNED')

    const frame = await db.questionFrame.findUnique({ where: { id: frameIdOf(seed, 1) } })
    expect(frame.result).toBe('CORRECT')
    expect(frame.appealStatus).toBe('OVERTURNED')
    expect(frame.revision).toBe(2)
    expect(events.map((event) => event.eventType)).toEqual([
      'grading.appeal-resolved.v1',
      'grading.overturned.v1',
    ])
    const appeal = await db.gradingAppeal.findUnique({ where: { id: `apl_${seed.reportId}` } })
    expect(appeal.status).toBe('OVERTURNED')
    expect(appeal.resolvedAt).not.toBe(null)
    const snapshot = await db.questionFrameRevision.findFirst({ where: { frameId: frameIdOf(seed, 1) } })
    expect(snapshot.source).toBe('APPEAL')
    expect(snapshot.result).toBe('WRONG')
  })

  it('仍错：保持原判，只发复核结束事件', async () => {
    const seed = await seedReport(db)
    await seedAppeal(seed)
    // 作答要真的算错，否则数学复算会把模型的「错」纠正成「对」。
    const { worker, events } = workerOf(seed, gradedAs('WRONG', '确实是 86，孩子算错了', '86'))

    const claim = await worker.claimNext()
    expect(await worker.review(claim!)).toBe('UPHELD')

    const frame = await db.questionFrame.findUnique({ where: { id: frameIdOf(seed, 1) } })
    expect(frame.result).toBe('WRONG')
    expect(frame.appealStatus).toBe('UPHELD')
    expect(events.map((event) => event.eventType)).toEqual(['grading.appeal-resolved.v1'])
  })

  it('待确认：转待确认并说明缺什么信息', async () => {
    const seed = await seedReport(db)
    await seedAppeal(seed, 'UNDETERMINED', '看不清')
    const { worker, events } = workerOf(seed, gradedAs('UNDETERMINED', '照片仍然看不出这一步'))

    const claim = await worker.claimNext()
    expect(await worker.review(claim!)).toBe('UNDETERMINED')

    const frame = await db.questionFrame.findUnique({ where: { id: frameIdOf(seed, 1) } })
    expect(frame.result).toBe('UNDETERMINED')
    expect(frame.appealStatus).toBe('UNDETERMINED')
    expect(frame.appealNote).toContain('看不出')
    expect(events.map((event) => event.eventType)).toEqual(['grading.appeal-resolved.v1'])
  })

  it('同一申诉不会被两个进程重复处理', async () => {
    const seed = await seedReport(db)
    await seedAppeal(seed)
    const first = workerOf(seed, gradedAs('CORRECT', '改判'))
    const claim = await first.worker.claimNext()
    expect(claim).not.toBe(null)
    // 已领取后其他进程领不到同一条。
    const second = workerOf(seed, gradedAs('CORRECT', '改判'))
    expect(await second.worker.claimNext()).toBe(null)
  })
})
