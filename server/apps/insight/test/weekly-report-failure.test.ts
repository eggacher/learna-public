/**
 * 周报失败路径（拍板 #2）：上游读不到时重试 3 次 → 落 FAILED → 补生成能救回来。
 *
 * 用替身而不是真服务：要让 task 服务「返回 500」才能触发这条路径，
 * 真服务跑起来时它总是好的。编排逻辑与真实 Prisma 一起跑，只有上游调用被替换。
 */
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '../src/generated/client/index.js'
import { WeeklyReportService } from '../src/insights/weekly-report.service'
import { loadEnv } from '@server/http'

loadEnv()

const prisma = new PrismaClient()
const childId = `s7fail_${Date.now()}`

/** 失败的 task 客户端：每次调用都像上游 500 一样抛错。 */
const brokenTaskClient = {
  weeklySummary: async () => {
    throw new Error('task weekly summary failed: 500')
  },
}

/** 正常的 task 客户端：周报能生成，用来验「补生成能救回来」。 */
const healthyTaskClient = {
  weeklySummary: async () => ({
    taskSummary: { onTimeCompleted: 1, overdueCompleted: 0, removed: 0, incomplete: 0 },
    focusSeconds: 600,
    dailyCheckInCount: 0,
  }),
}

const quietBus = { publish: async () => {} } as unknown as ConstructorParameters<typeof WeeklyReportService>[2]
const quietScheduler = { register: () => {} } as unknown as ConstructorParameters<typeof WeeklyReportService>[3]

afterAll(async () => {
  await prisma.weeklyReport.deleteMany({ where: { childId } })
  await prisma.childRegistry.deleteMany({ where: { childId } })
  await prisma.$disconnect()
})

describe('周报生成失败与补生成', () => {
  it('上游读不到时重试 3 次后落 FAILED，并记下原因（不写假的 0 计数报告）', async () => {
    const service = new WeeklyReportService(prisma, brokenTaskClient, quietBus, quietScheduler)
    const outcome = await service.generateForChild(childId, '2026-10-19')
    expect(outcome).toBe('FAILED')

    const row = await prisma.weeklyReport.findUnique({
      where: { childId_weekStart: { childId, weekStart: new Date('2026-10-19T00:00:00Z') } },
    })
    expect(row?.status).toBe('FAILED')
    expect(row?.attempts).toBe(3)
    expect(row?.failureReason).toContain('task weekly summary failed')
    // 关键：失败时不能留下「0 个任务」的快照——那是把故障伪装成数据
    expect(row?.snapshot).toBeNull()
  })

  it('补生成（internal）把 FAILED 覆盖成 PUBLISHED', async () => {
    const service = new WeeklyReportService(prisma, healthyTaskClient, quietBus, quietScheduler)
    const outcome = await service.generateForChild(childId, '2026-10-19')
    expect(outcome).toBe('PUBLISHED')

    const row = await prisma.weeklyReport.findUnique({
      where: { childId_weekStart: { childId, weekStart: new Date('2026-10-19T00:00:00Z') } },
    })
    expect(row?.status).toBe('PUBLISHED')
    expect(row?.failureReason).toBeNull()
    const snapshot = row?.snapshot as { taskSummary: { onTimeCompleted: number }; focusMinutes: number }
    expect(snapshot.taskSummary.onTimeCompleted).toBe(1)
    expect(snapshot.focusMinutes).toBe(10)
  })

  it('已 PUBLISHED 的周报再补生成是空操作：快照不回改', async () => {
    const changedClient = {
      weeklySummary: async () => ({
        taskSummary: { onTimeCompleted: 99, overdueCompleted: 0, removed: 0, incomplete: 0 },
        focusSeconds: 0,
        dailyCheckInCount: 0,
      }),
    }
    const service = new WeeklyReportService(prisma, changedClient, quietBus, quietScheduler)
    const outcome = await service.generateForChild(childId, '2026-10-19')
    expect(outcome).toBe('SKIPPED')

    const row = await prisma.weeklyReport.findUnique({
      where: { childId_weekStart: { childId, weekStart: new Date('2026-10-19T00:00:00Z') } },
    })
    const snapshot = row?.snapshot as { taskSummary: { onTimeCompleted: number } }
    // 仍然是第一次生成时的 1，不随后续数据变化
    expect(snapshot.taskSummary.onTimeCompleted).toBe(1)
  })
})
