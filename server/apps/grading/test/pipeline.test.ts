/**
 * 流水线成功路径：完成、复核、复算兜底、漏题、事件失败不回滚。
 * 用真实数据库 + 受控替身端口；不调用任何真实供应商。
 */
import { describe, expect, it, vi } from 'vitest'
import { logger } from '@server/log'
import { processedKey } from '../src/storage/storage.keys'
import { loadEnv } from '@server/http'
import { PrismaClient } from '../src/generated/client/index.js'
import { RecheckService } from '../src/frames/recheck.service.js'
import { GradingPipelineService } from '../src/pipeline/pipeline.service.js'
import type { PublishInput } from '../src/pipeline/pipeline.service'
import { fakeStages, options } from './pipeline-fixtures'
import { claimOf, seedReport } from './pipeline-seed'
import type { FrameGradeInput, FrameGradeResult, VisionGraderPort } from '../src/pipeline/ports'

loadEnv()
const db = new PrismaClient()

const makePipeline = (storage: never, stages = fakeStages(), publish: (input: PublishInput) => Promise<void> = async () => {}) => ({
  process: (claim: { reportId: string; childId: string; owner: string; attemptNo: number }) =>
    new GradingPipelineService(db, storage, stages, options, new RecheckService(db, storage, stages, options)).process(
      claim,
      { publish },
    ),
})

/** 只替换判题一步，其余保持默认替身。 */
/**
 * 测试替身多数只关心「返回哪几帧」，学科识别不是这些用例的考点。
 * 这里统一补成契约要求的 GradeResponse，避免每个用例重复包一层。
 */
const withGrader = (grade: VisionGraderPort['grade']) =>
  fakeStages({
    grader: {
      async grade(input) {
        const result = await grade(input)
        return Array.isArray(result) ? { subject: input.subject ?? 'MATH', frames: result } : result
      },
    },
  })

const result = (frame: FrameGradeInput, over: Partial<FrameGradeResult> = {}): FrameGradeResult => ({
  frameId: frame.frameId,
  question: '3/4 + 1/4 = ▢',
  studentAnswer: '1',
  result: 'CORRECT',
  explanation: '解析',
  errorReason: null,
  knowledgePointName: '分数加法',
  confidence: 0.95,
  ...over,
})

describe('成功路径', () => {
  it('阶段计时关联报告且不包含题目正文', async () => {
    const seed = await seedReport(db)
    const log = vi.spyOn(logger, 'info').mockImplementation(() => {})
    try {
      expect(await makePipeline(seed.storage).process(claimOf(seed))).toBe('COMPLETED')
      const entries = log.mock.calls
        .filter((call) => call[0] === '[grading-timing]')
        .map((call) => JSON.parse(String(call[1])) as {
          reportId: string; attemptNo: number; stage: string; elapsedMs: number; outcome: string
        })
      expect(entries.map((entry) => entry.stage)).toEqual([
        'preprocess', 'papercut', 'crop', 'grade-batch', 'grade', 'persist', 'claim-processing',
      ])
      for (const entry of entries) {
        expect(entry.reportId).toBe(seed.reportId)
        expect(entry.attemptNo).toBe(1)
        expect(entry.outcome).toBe('completed')
        expect(entry.elapsedMs).toBeGreaterThanOrEqual(0)
        const expectedKeys = entry.stage === 'grade-batch'
          ? ['attemptNo', 'batchIndex', 'batchScope', 'elapsedMs', 'frameCount', 'outcome', 'reportId', 'stage']
          : ['attemptNo', 'elapsedMs', 'outcome', 'reportId', 'stage']
        expect(Object.keys(entry).sort()).toEqual(expectedKeys)
      }
    } finally {
      log.mockRestore()
    }
  })

  it('写题框、记置信度、存处理图、发一次事件、报告置完成', async () => {
    const seed = await seedReport(db)
    const published: PublishInput[] = []
    const pipeline = makePipeline(seed.storage, fakeStages(), async (input) => {
      published.push(input)
    })

    expect(await pipeline.process(claimOf(seed))).toBe('COMPLETED')

    const report = await db.gradingReport.findUnique({
      where: { id: seed.reportId },
      include: { frames: { orderBy: { frameIndex: 'asc' } } },
    })
    expect(report?.status).toBe('COMPLETED')
    expect(report?.frames).toHaveLength(4)
    expect(report?.frames[0]!.result).toBe('CORRECT')
    expect(report?.frames[1]!.result).toBe('WRONG')
    expect(report?.frames[0]!.confidence).toBeCloseTo(0.9)
    // 判错的题带多小题分段；正确题不带，读取端回落整段 explanation。
    expect(report?.frames[1]!.explanationItems).toEqual([
      {
        label: '第1题',
        question: '12 × 8 = （填空）',
        studentLine: '12 × 8 = 86',
        verdict: 'WRONG',
        detail: '计算错误',
      },
    ])
    expect(report?.frames[1]!.itemRelation).toBe('INDEPENDENT')
    expect(report?.frames[0]!.explanationItems).toBeNull()
    expect(report?.frames[0]!.itemRelation).toBeNull()
    expect(report?.processedStorageKey).toContain('processed/')
    expect(report?.claimOwner).toBe(null)

    expect(published).toHaveLength(1)
    expect(published[0]!.frames).toHaveLength(4)

    const attempt = await db.gradingAttempt.findFirst({ where: { reportId: seed.reportId } })
    expect(attempt?.status).toBe('SUCCEEDED')
  })

  it('重新预处理不能复用旧图文件，报告所读字节必须与切题输入一致', async () => {
    const seed = await seedReport(db)
    const original = await seed.storage.read(`images/${seed.childId}/${seed.imageId}.png`)
    const previousKey = processedKey(seed.childId, seed.reportId, 'image/png')
    await seed.storage.put(previousKey, Buffer.from('上次未完成执行遗留的处理图'), 'image/png')
    const pipeline = makePipeline(seed.storage)
    expect(await pipeline.process(claimOf(seed))).toBe('COMPLETED')
    const report = await db.gradingReport.findUniqueOrThrow({ where: { id: seed.reportId } })
    expect((await seed.storage.read(report.processedStorageKey!)).content).toEqual(original.content)
    expect(report.processedStorageKey).not.toBe(previousKey)
  })

  it('低置信题复核后取置信度更高的一次', async () => {
    const seed = await seedReport(db)
    let calls = 0
    const pipeline = makePipeline(
      seed.storage,
      withGrader(async ({ frames }) => {
        calls += 1
        if (frames.length > 1) {
          return {
            subject: 'MATH',
            frames: frames.map((frame) => result(frame, { result: 'UNDETERMINED', confidence: 0.4 })),
          }
        }
        return {
          subject: 'MATH',
          frames: frames.map((frame) => result(frame, { confidence: 0.93, explanation: '复核确认' })),
        }
      }),
    )

    expect(await pipeline.process(claimOf(seed))).toBe('COMPLETED')
    // 4 题整页一次 + 4 次单题复核
    expect(calls).toBe(5)
    const frames = await db.questionFrame.findMany({ where: { reportId: seed.reportId }, orderBy: { frameIndex: 'asc' } })
    expect(frames[0]!.result).toBe('CORRECT')
    expect(frames[0]!.confidence).toBeCloseTo(0.93)
  })

  it('两次都低置信的题保持待确认，不硬给结论', async () => {
    const seed = await seedReport(db)
    const pipeline = makePipeline(seed.storage, withGrader(async ({ frames }) => frames.map((frame) => result(frame, { confidence: 0.5 }))))
    expect(await pipeline.process(claimOf(seed))).toBe('COMPLETED')
    const frames = await db.questionFrame.findMany({ where: { reportId: seed.reportId } })
    expect(frames.every((frame) => frame.result === 'UNDETERMINED')).toBe(true)
  })

  it('数学客观题复算改写模型结论', async () => {
    const seed = await seedReport(db)
    const pipeline = makePipeline(
      seed.storage,
      withGrader(async ({ frames }) =>
        frames.map((frame) =>
          result(frame, { question: '12 × 8 = ▢', studentAnswer: '86', result: 'CORRECT', confidence: 0.95 }),
        ),
      ),
    )
    await pipeline.process(claimOf(seed))
    const frames = await db.questionFrame.findMany({ where: { reportId: seed.reportId } })
    // 12×8=96，孩子写 86：复算必须覆盖模型结论
    expect(frames.every((frame) => frame.result === 'WRONG')).toBe(true)
  })

  it('题号和算式间有空格时，复算不能将正确结论改错', async () => {
    const seed = await seedReport(db)
    const pipeline = makePipeline(seed.storage, withGrader(async ({ frames }) =>
      frames.map((frame) => result(frame, {
        question: '15. 25+18=', studentAnswer: '43', result: 'CORRECT', confidence: 0.95,
      }))))
    expect(await pipeline.process(claimOf(seed))).toBe('COMPLETED')
    const frames = await db.questionFrame.findMany({ where: { reportId: seed.reportId } })
    expect(frames.every((frame) => frame.result === 'CORRECT')).toBe(true)
  })

  it('模型漏掉的题标待确认，整页仍算完成', async () => {
    const seed = await seedReport(db)
    const pipeline = makePipeline(seed.storage, withGrader(async ({ frames }) => frames.slice(1).map((frame) => result(frame))))
    expect(await pipeline.process(claimOf(seed))).toBe('COMPLETED')
    const frames = await db.questionFrame.findMany({ where: { reportId: seed.reportId }, orderBy: { frameIndex: 'asc' } })
    expect(frames[0]!.result).toBe('UNDETERMINED')
    expect(frames.slice(1).every((frame) => frame.result === 'CORRECT')).toBe(true)
  })

  it('事件发布失败不影响报告完成', async () => {
    const seed = await seedReport(db)
    const pipeline = makePipeline(seed.storage, fakeStages(), async () => {
      throw new Error('MQ 挂了')
    })
    expect(await pipeline.process(claimOf(seed))).toBe('COMPLETED')
    const report = await db.gradingReport.findUnique({ where: { id: seed.reportId } })
    expect(report?.status).toBe('COMPLETED')
  })
})
