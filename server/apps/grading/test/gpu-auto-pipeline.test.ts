/**
 * GPU 自动档流水线（S11 U1）：候选自动判题，有风险时在报告提示，
 * 候选快照与判题输入同源，超过 40 题分批合并。
 * 真实数据库 + GPU stub 服务 + fake 判题替身，不调用真实供应商。
 */
import { createServer, type Server } from 'node:http'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { loadEnv } from '@server/http'
import { PrismaClient } from '../src/generated/client/index.js'
import { RecheckService } from '../src/frames/recheck.service.js'
import { GradingPipelineService, type PublishInput } from '../src/pipeline/pipeline.service.js'
import { createGpuAutoProviders } from '../src/pipeline/providers/gpu-auto.provider'
import { fakeStages, options } from './pipeline-fixtures'
import { claimOf, seedReport } from './pipeline-seed'

loadEnv()
const db = new PrismaClient()
const PNG_BYTES = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'page.png'))
let server: Server | undefined

afterEach(async () => {
  if (server) {
    await new Promise<void>((resolve, reject) => server!.close((error) => error ? reject(error) : resolve()))
    server = undefined
  }
})

/** GPU stub：segment 返回指定的题号/区域（像素坐标，页面按 4×4 算）。 */
async function startGpuStub(segmentBody: unknown): Promise<string> {
  server = createServer((request, response) => {
    response.setHeader('content-type', 'application/json')
    response.end(JSON.stringify(request.url === '/api/v1/enhance'
      // 尺寸必须与 image_base64 实际 PNG 一致，客户端会 sniff 校验。
      ? { status: 'needs-review', width: 640, height: 860, image_base64: PNG_BYTES.toString('base64'), reasons: ['增强完成，请复核'] }
      : segmentBody))
  })
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') {
    throw new Error('测试服务地址无效')
  }
  return `http://127.0.0.1:${address.port}`
}

/** GPU 自动档替身流水线：增强+切题走 stub，判题保持 fake。 */
async function makeGpuPipeline(segmentBody: unknown) {
  const seed = await seedReport(db)
  const baseUrl = await startGpuStub(segmentBody)
  const gpu = createGpuAutoProviders({ baseUrl, serviceToken: 'stub-token', timeoutMs: 5000 })
  const stages = { ...fakeStages(), processor: gpu.processor, paperCut: gpu.paperCut, autoConfirm: gpu.autoConfirm }
  const pipeline = (publish: (input: PublishInput) => Promise<void> = async () => {}) => ({
    process: (claim: { reportId: string; childId: string; owner: string; attemptNo: number }) =>
      new GradingPipelineService(db, seed.storage, stages, options, new RecheckService(db, seed.storage, stages, options))
        .process(claim, { publish }),
  })
  return { seed, pipeline }
}

describe('GPU 自动档流水线（S11 U1）', () => {
  it('超过 40 个候选自动分批并合并成同一份报告', async () => {
    const questions = Array.from({ length: 41 }, (_, index) => ({
      label: String(index + 1), regions: [[0, 0, 640, 860]], materials: [],
    }))
    const { seed, pipeline } = await makeGpuPipeline({
      status: 'needs-review', width: 640, height: 860, questions,
      unassigned: [], reasons: ['请对照原图复核切题结果'],
      association_suggestions: [], continuation_suggestions: [],
    })
    expect(await pipeline().process(claimOf(seed))).toBe('COMPLETED')
    expect(await db.questionFrame.count({ where: { reportId: seed.reportId } })).toBe(41)
  }, 30_000)

  it('题号连续但有未归属区域时提示可能遗漏', async () => {
    const { seed, pipeline } = await makeGpuPipeline({
      status: 'needs-review', width: 640, height: 860,
      questions: [{ label: '(1)', regions: [[0, 0, 640, 860]], materials: [] }],
      unassigned: [[0, 0, 100, 100]], reasons: ['区域待确认'],
      association_suggestions: [], continuation_suggestions: [],
    })
    expect(await pipeline().process(claimOf(seed))).toBe('COMPLETED')
    const report = await db.gradingReport.findUnique({ where: { id: seed.reportId } })
    expect(report?.possibleMissingQuestions).toBe(true)
  })

  it('零候选不生成空报告', async () => {
    const { seed, pipeline } = await makeGpuPipeline({
      status: 'needs-review', width: 640, height: 860, questions: [],
      unassigned: [], reasons: ['没有检测到题目'],
      association_suggestions: [], continuation_suggestions: [],
    })
    expect(await pipeline().process(claimOf(seed))).toBe('FAILED')
    const report = await db.gradingReport.findUnique({ where: { id: seed.reportId } })
    expect(report?.failureCode).toBe('PAPER_CUT_FAILED')
  })
  it('健康判据通过：自动判题出报告，题框带内容区域', async () => {
    const { seed, pipeline } = await makeGpuPipeline({
      status: 'needs-review', width: 640, height: 860,
      questions: [
        { label: '1', regions: [[0, 0, 320, 860]], materials: [] },
        { label: '2', regions: [[320, 0, 640, 860]], materials: [] },
      ],
      unassigned: [],
      // needs-review 语义要求原因非空；非截断类提示不拦自动批改。
      reasons: ['请对照原图复核切题结果'],
      association_suggestions: [],
      continuation_suggestions: [],
    })
    const published: PublishInput[] = []

    expect(await pipeline(async (input) => { published.push(input) }).process(claimOf(seed))).toBe('COMPLETED')

    const report = await db.gradingReport.findUnique({
      where: { id: seed.reportId },
      include: { frames: { orderBy: { frameIndex: 'asc' } } },
    })
    expect(report?.status).toBe('COMPLETED')
    expect(report?.frames).toHaveLength(2)
    expect(report?.pendingPreviewId).toBeNull()
    // 多区域候选的外包围盒：页面 4×4，(0,0)-(2,4) 即左半页。
    expect(report?.frames[0]!.bboxWidth).toBeCloseTo(50)
    expect(published).toHaveLength(1)
  })

  it('题号断档：自动批改并提示可能遗漏，候选快照保留', async () => {
    const { seed, pipeline } = await makeGpuPipeline({
      status: 'needs-review', width: 640, height: 860,
      questions: [
        { label: '1', regions: [[0, 0, 320, 860]], materials: [] },
        { label: '3', regions: [[320, 0, 640, 860]], materials: [] },
      ],
      unassigned: [[0, 0, 160, 215]],
      reasons: ['请对照原图复核切题结果'],
      association_suggestions: [],
      continuation_suggestions: [],
    })

    expect(await pipeline().process(claimOf(seed))).toBe('COMPLETED')

    const report = await db.gradingReport.findUnique({ where: { id: seed.reportId } })
    expect(report?.status).toBe('COMPLETED')
    expect(report?.possibleMissingQuestions).toBe(true)
    expect(report?.pendingPreviewId).toBeNull()
    expect(await db.questionFrame.count({ where: { reportId: seed.reportId } })).toBe(2)
    const preview = await db.gradingGpuPreview.findFirst({ where: { imageId: seed.imageId } })
    const candidates = preview?.candidates as { questions: { label: string }[]; unassigned: unknown[] }
    expect(candidates.questions.map((question) => question.label)).toEqual(['1', '3'])
    expect(candidates.unassigned).toHaveLength(1)
  })

  it('截断告警：仍然出报告并提示可能遗漏', async () => {
    const { seed, pipeline } = await makeGpuPipeline({
      status: 'needs-review', width: 640, height: 860,
      questions: [{ label: '1', regions: [[0, 0, 640, 860]], materials: [] }],
      unassigned: [],
      reasons: ['检测到文字紧贴图片边缘，可能存在内容截断，请对照原图核对'],
      association_suggestions: [],
      continuation_suggestions: [],
    })

    expect(await pipeline().process(claimOf(seed))).toBe('COMPLETED')

    const report = await db.gradingReport.findUnique({ where: { id: seed.reportId } })
    expect(report?.possibleMissingQuestions).toBe(true)
    const preview = await db.gradingGpuPreview.findFirst({ where: { imageId: seed.imageId } })
    const candidates = preview?.candidates as { reasons: string[] }
    expect(candidates.reasons[0]).toContain('截断')
  })
})
