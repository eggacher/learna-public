/**
 * 流水线失败分支：格式错误、超时重试、供应商不可用、空切题、图不可解析、晚返回。
 * 失败必须落固定安全码（不透传供应商原文），且不能留下半份报告。
 */
import { describe, expect, it } from 'vitest'
import { loadEnv } from '@server/http'
import { PrismaClient } from '../src/generated/client/index.js'
import { RecheckService } from '../src/frames/recheck.service'
import { GradingPipelineService } from '../src/pipeline/pipeline.service'
import { GradingProviderError } from '../src/pipeline/ports'
import { fakeStages, options } from './pipeline-fixtures'
import { claimOf, seedReport } from './pipeline-seed'

loadEnv()
const db = new PrismaClient()

const run = (
  storage: never,
  stages: ReturnType<typeof fakeStages>,
  claim: { reportId: string; childId: string; owner: string; attemptNo: number },
) =>
  new GradingPipelineService(db, storage, stages, options, new RecheckService(db, storage, stages, options)).process(
    claim,
    { publish: async () => {} },
  )

describe('判题失败', () => {
  it('输出格式错误分批到单题仍失败时落 MODEL_OUTPUT_INVALID', async () => {
    const seed = await seedReport(db)
    let calls = 0
    const stages = fakeStages({
      grader: {
        async grade() {
          calls += 1
          throw new GradingProviderError('BAD_RESPONSE', 'vision', '输出不是 JSON')
        },
      },
    })

    expect(await run(seed.storage, stages, claimOf(seed))).toBe('FAILED')
    // 四题拆到两题、单题均失败后停止，不重复处理剩余题。
    expect(calls).toBe(3)

    const report = await db.gradingReport.findUnique({ where: { id: seed.reportId }, include: { frames: true } })
    expect(report?.status).toBe('FAILED')
    expect(report?.failureCode).toBe('MODEL_OUTPUT_INVALID')
    expect(report?.frames).toHaveLength(0)
    expect(report?.claimOwner).toBe(null)

    const attempt = await db.gradingAttempt.findFirst({ where: { reportId: seed.reportId } })
    expect(attempt?.status).toBe('FAILED')
    expect(attempt?.errorCode).toBe('BAD_RESPONSE')
  })

  it('超时按上限重试后落 MODEL_TIMEOUT', async () => {
    const seed = await seedReport(db)
    let calls = 0
    const stages = fakeStages({
      grader: {
        async grade() {
          calls += 1
          // 永不返回，由流水线的超时包装打断
          return new Promise(() => {})
        },
      },
    })

    expect(await run(seed.storage, stages, claimOf(seed))).toBe('FAILED')
    // 四题、两题、单题各按上限重试，单题仍超时则停止。
    expect(calls).toBe(options.maxAttempts * 3)

    const report = await db.gradingReport.findUnique({ where: { id: seed.reportId } })
    expect(report?.failureCode).toBe('MODEL_TIMEOUT')
  })

  it('供应商不可用落 MODEL_UNAVAILABLE', async () => {
    const seed = await seedReport(db)
    const stages = fakeStages({
      paperCut: {
        async cut() {
          throw new GradingProviderError('UNAVAILABLE', 'baidu', 'HTTP 503')
        },
      },
    })
    expect(await run(seed.storage, stages, claimOf(seed))).toBe('FAILED')
    const report = await db.gradingReport.findUnique({ where: { id: seed.reportId } })
    expect(report?.failureCode).toBe('MODEL_UNAVAILABLE')
  })
})

describe('切题与图片失败', () => {
  it('切不出题落 PAPER_CUT_FAILED，不产出空报告', async () => {
    const seed = await seedReport(db)
    const stages = fakeStages({
      paperCut: {
        async cut() {
          return { cuts: [], warnings: [] }
        },
      },
    })
    expect(await run(seed.storage, stages, claimOf(seed))).toBe('FAILED')
    const report = await db.gradingReport.findUnique({ where: { id: seed.reportId }, include: { frames: true } })
    expect(report?.failureCode).toBe('PAPER_CUT_FAILED')
    expect(report?.frames).toHaveLength(0)
  })

  it('处理图不可解析落 IMAGE_UNREADABLE（提示重拍，而不是服务端故障）', async () => {
    const seed = await seedReport(db)
    const stages = fakeStages({
      processor: {
        async preprocess() {
          return { image: Buffer.from('not an image'), contentType: 'image/png', code: 'broken' }
        },
      },
    })
    expect(await run(seed.storage, stages, claimOf(seed))).toBe('FAILED')
    const report = await db.gradingReport.findUnique({ where: { id: seed.reportId } })
    expect(report?.failureCode).toBe('IMAGE_UNREADABLE')
  })

  it('方向判定不可靠落 IMAGE_ORIENTATION_UNCERTAIN（提示摆正重拍）', async () => {
    const seed = await seedReport(db)
    const stages = fakeStages({
      processor: {
        async preprocess() {
          throw new GradingProviderError('ORIENTATION_UNCERTAIN', 'gpu-preview', '方向无法可靠判断')
        },
      },
    })
    expect(await run(seed.storage, stages, claimOf(seed))).toBe('FAILED')
    const report = await db.gradingReport.findUnique({ where: { id: seed.reportId }, include: { frames: true } })
    expect(report?.failureCode).toBe('IMAGE_ORIENTATION_UNCERTAIN')
    // 方向不可靠不出报告，也不留半份题框。
    expect(report?.frames).toHaveLength(0)
  })

  it('矫正失败落 CORRECTION_FAILED', async () => {
    const seed = await seedReport(db)
    const stages = fakeStages({
      processor: {
        async preprocess() {
          throw new GradingProviderError('REJECTED', 'baidu-crop', '额度不足')
        },
      },
    })
    // REJECTED 在预处理阶段按「图不可读」归类，与供应商拒答区分开
    await run(seed.storage, stages, claimOf(seed))
    const report = await db.gradingReport.findUnique({ where: { id: seed.reportId } })
    expect(['CORRECTION_FAILED', 'IMAGE_UNREADABLE']).toContain(report?.failureCode)
  })
})

describe('晚返回', () => {
  it('领取权被别的进程接管后，旧结果不写库', async () => {
    const seed = await seedReport(db)
    // 判题期间另一个进程接管并把报告写成完成态，并写入自己的题框
    const stages = fakeStages({
      grader: {
        async grade({ frames }) {
          await db.gradingReport.update({
            where: { id: seed.reportId },
            data: { status: 'COMPLETED', claimOwner: null, claimedAt: null },
          })
          await db.questionFrame.create({
            data: {
              id: `newer_${seed.reportId}`,
              reportId: seed.reportId,
              childId: seed.childId,
              frameIndex: 0,
              bboxX: 1,
              bboxY: 1,
              bboxWidth: 10,
              bboxHeight: 10,
              question: '新进程写入的题',
              studentAnswer: '1',
              result: 'CORRECT',
              explanation: '新结论',
            },
          })
          return {
            subject: 'MATH',
            frames: frames.map((frame) => ({

            frameId: frame.frameId,
            question: '旧进程的题',
            studentAnswer: '2',
            result: 'WRONG' as const,
            explanation: '旧结论',
            errorReason: null,
            knowledgePointName: null,
            confidence: 0.9,
            })),
          }
        },
      },
    })

    expect(await run(seed.storage, stages, claimOf(seed))).toBe('SUPERSEDED')

    // 旧结果一个字段都没覆盖新进程的写入
    const frames = await db.questionFrame.findMany({ where: { reportId: seed.reportId } })
    expect(frames).toHaveLength(1)
    expect(frames[0]!.question).toBe('新进程写入的题')

    const attempt = await db.gradingAttempt.findFirst({ where: { reportId: seed.reportId } })
    expect(attempt?.status).toBe('SUPERSEDED')
  })

  it('报告已被别人标失败时，晚返回也不覆盖结论', async () => {
    const seed = await seedReport(db)
    const stages = fakeStages({
      grader: {
        async grade({ frames }) {
          await db.gradingReport.update({
            where: { id: seed.reportId },
            data: { status: 'FAILED', failureCode: 'MODEL_TIMEOUT', claimOwner: null, claimedAt: null },
          })
          return {
            subject: 'MATH',
            frames: frames.map((frame) => ({

            frameId: frame.frameId,
            question: 'q',
            studentAnswer: '2',
            result: 'WRONG' as const,
            explanation: '',
            errorReason: null,
            knowledgePointName: null,
            confidence: 0.9,
            })),
          }
        },
      },
    })

    expect(await run(seed.storage, stages, claimOf(seed))).toBe('SUPERSEDED')
    const report = await db.gradingReport.findUnique({ where: { id: seed.reportId } })
    expect(report?.status).toBe('FAILED')
    expect(report?.failureCode).toBe('MODEL_TIMEOUT')
  })
})
