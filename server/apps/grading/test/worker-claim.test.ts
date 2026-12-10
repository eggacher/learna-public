/**
 * 领取与进程重启：报告不会因为进程崩了永远卡在「处理中」。
 * 直接构造 ReportWorker，不启动 Nest（轮询循环用 drain 手动驱动）。
 */
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { logger } from '@server/log'
import { loadEnv } from '@server/http'
import { PrismaClient } from '../src/generated/client/index.js'
import { ReportWorker } from '../src/pipeline/report-worker.service'
import { withClaimHeartbeat } from '../src/pipeline/claim-heartbeat'
import { options } from './pipeline-fixtures'
import { seedReport } from './pipeline-seed'

loadEnv()
const db = new PrismaClient()

// 领取是全局队列：跑测试前先把历史残留的「处理中」报告清掉，
// 否则断言会落到别的用例留下的单子上。
beforeAll(async () => {
  await db.gradingReport.updateMany({
    where: { status: 'PROCESSING' },
    data: { status: 'FAILED', failureCode: 'INTERNAL_ERROR' },
  })
})

const worker = () =>
  new ReportWorker(
    db,
    { process: async () => 'COMPLETED' } as never,
    options,
    { publish: async () => {} } as never,
  )

describe('领取', () => {
  it('记录新入队等待时间，旧数据不推造', async () => {
    const seed = await seedReport(db, { claimedBy: null, claimedAt: null, attemptNo: 0 })
    const queuedAt = new Date('2026-01-01T00:00:00.000Z')
    await db.gradingReport.update({ where: { id: seed.reportId }, data: { queuedAt } })
    const log = vi.spyOn(logger, 'info').mockImplementation(() => {})
    try {
      const claim = await worker().claimNext(new Date(queuedAt.getTime() + 3000))
      expect(claim?.reportId).toBe(seed.reportId)
      const record = log.mock.calls.find((call) => call[0] === '[grading-timing]')
      expect(JSON.parse(String(record?.[1]))).toMatchObject({
        reportId: seed.reportId, stage: 'queue', outcome: 'completed', elapsedMs: 3000,
      })
    } finally {
      log.mockRestore()
      await db.gradingReport.update({ where: { id: seed.reportId }, data: { status: 'FAILED' } })
    }
  })

  it('缺失入队时间时记录未知', async () => {
    const seed = await seedReport(db, { claimedBy: null, claimedAt: null, attemptNo: 0 })
    await db.gradingReport.update({ where: { id: seed.reportId }, data: { queuedAt: null } })
    const log = vi.spyOn(logger, 'info').mockImplementation(() => {})
    try {
      const claim = await worker().claimNext()
      expect(claim?.reportId).toBe(seed.reportId)
      const record = log.mock.calls.find((call) => call[0] === '[grading-timing]')
      expect(JSON.parse(String(record?.[1]))).toMatchObject({
        reportId: seed.reportId, stage: 'queue', outcome: 'unknown', elapsedMs: null,
      })
    } finally {
      log.mockRestore()
      await db.gradingReport.update({ where: { id: seed.reportId }, data: { status: 'FAILED' } })
    }
  })

  it('未领取的处理中报告能被领到，并写一条执行记录', async () => {
    const seed = await seedReport(db, { claimedBy: null, claimedAt: null, attemptNo: 0 })
    const claim = await worker().claimNext()

    expect(claim?.reportId).toBe(seed.reportId)
    const report = await db.gradingReport.findUnique({ where: { id: seed.reportId } })
    expect(report?.claimOwner).toBe(claim?.owner)
    expect(report?.attemptCount).toBe(1)

    const attempts = await db.gradingAttempt.findMany({ where: { reportId: seed.reportId } })
    expect(attempts).toHaveLength(1)
    expect(attempts[0]!.status).toBe('RUNNING')
  })

  it('另一个进程正在处理时领不到（领取权新鲜）', async () => {
    const seed = await seedReport(db, { claimedBy: 'worker-b', claimedAt: new Date() })
    // 队列里可能还有历史数据，断言「这份不会被领走」而不是「一定返回 null」
    const claim = await worker().claimNext()
    expect(claim?.reportId).not.toBe(seed.reportId)
    const report = await db.gradingReport.findUnique({ where: { id: seed.reportId } })
    expect(report?.claimOwner).toBe('worker-b')
  })

  it('领取超时后被重新领取（模拟进程崩溃重启）', async () => {
    const stale = new Date(Date.now() - options.claimTtlMs - 60_000)
    const seed = await seedReport(db, { claimedBy: 'crashed-worker', claimedAt: stale })
    const claim = await worker().claimNext()

    expect(claim?.reportId).toBe(seed.reportId)
    const report = await db.gradingReport.findUnique({ where: { id: seed.reportId } })
    expect(report?.claimOwner).toBe(claim?.owner)
    // 第二次领取：执行序号递增，便于区分是谁写的
    expect(report?.attemptCount).toBe(2)
  })

  it('已完成的报告不会被重新领取', async () => {
    const seed = await seedReport(db, { claimedBy: null, claimedAt: null, attemptNo: 1 })
    await db.gradingReport.update({ where: { id: seed.reportId }, data: { status: 'COMPLETED' } })
    const before = await db.gradingReport.findUnique({ where: { id: seed.reportId } })
    await worker().claimNext()
    const after = await db.gradingReport.findUnique({ where: { id: seed.reportId } })
    expect(after?.claimOwner).toBe(before?.claimOwner)
    expect(after?.attemptCount).toBe(before?.attemptCount)
  })

  it('已失败的报告不会被重新领取', async () => {
    const seed = await seedReport(db, { claimedBy: null, claimedAt: null, attemptNo: 1 })
    await db.gradingReport.update({ where: { id: seed.reportId }, data: { status: 'FAILED', failureCode: 'MODEL_TIMEOUT' } })
    const before = await db.gradingReport.findUnique({ where: { id: seed.reportId } })
    await worker().claimNext()
    const after = await db.gradingReport.findUnique({ where: { id: seed.reportId } })
    expect(after?.attemptCount).toBe(before?.attemptCount)
  })
})

describe('长时间批改领取续期', () => {
  it('处理超过领取期限时续期，其他处理进程不能抢单', async () => {
    const seed = await seedReport(db, { claimedBy: 'long-worker', claimedAt: new Date(), attemptNo: 1 })
    const claim = { reportId: seed.reportId, childId: seed.childId, owner: 'long-worker', attemptNo: 1 }
    await withClaimHeartbeat(db, claim, 120, async () => {
      await new Promise((resolve) => setTimeout(resolve, 300))
      const other = new ReportWorker(db, { process: async () => 'COMPLETED' } as never,
        { ...options, claimTtlMs: 120 }, { publish: async () => {} } as never)
      const taken = await other.claimNext()
      expect(taken?.reportId).not.toBe(seed.reportId)
      const report = await db.gradingReport.findUniqueOrThrow({ where: { id: seed.reportId } })
      expect(report.claimOwner).toBe('long-worker')
    })
    await db.gradingReport.update({ where: { id: seed.reportId }, data: { status: 'FAILED' } })
  })
})

describe('并发领取', () => {
  it('两个进程同时抢同一份时只有一个领到', async () => {
    const seed = await seedReport(db, { claimedBy: null, claimedAt: null, attemptNo: 0 })
    const [a, b] = await Promise.all([worker().claimNext(), worker().claimNext()])
    const reports = [a, b]
      .filter((claim) => claim?.reportId === seed.reportId)
      .map((claim) => claim!.owner)

    expect(reports).toHaveLength(1)
    const report = await db.gradingReport.findUnique({ where: { id: seed.reportId } })
    expect(report?.attemptCount).toBe(1)
  })
})
