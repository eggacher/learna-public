/** 资格事件先到、收录事件后到时，不能让暂停的题进入复习。 */
import { afterAll, describe, expect, it } from 'vitest'
import { loadEnv, newId } from '@server/http'
import { PrismaService } from '../src/prisma/prisma.module'
import { SchedulesService } from '../src/reviews/schedules.service'

loadEnv()
const prisma = new PrismaService()
afterAll(async () => prisma.$disconnect())

describe('资格先于分类完成', () => {
  it('移出先到时旧收录不能复活；重新收录后迟到的旧移出也不能取消', async () => {
    const childId = newId()
    const mistakeId = newId()
    const sourceRef = { type: 'DIRECT_PHOTO' as const, photoId: newId(), revision: 1 }
    const service = new SchedulesService(prisma, { publish: async () => {} } as never,
      { fetchSnapshot: async () => null } as never)
    const collected = { childId, mistakeId, sourceRef, subject: 'MATH', collectedAt: new Date().toISOString(), version: 1,
      knowledgePoint: { knowledgePointId: newId(), subject: 'MATH' as const, category: '数与代数', topic: '整数运算', label: '乘法', path: 'MATH/数与代数/整数运算/乘法', gradeBands: [], version: 1 } }
    try {
      await service.onRemovedByOverturning({ childId, mistakeId, sourceRef, reason: 'OVERTURNED', version: 2 })
      await service.onCollected(collected)
      expect(await prisma.reviewSchedule.findUnique({ where: { childId_mistakeId: { childId, mistakeId } } })).toBeNull()

      await service.onRestored({ childId, mistakeId, sourceRef, version: 3 })
      await service.onCollected({ ...collected, version: 4 })
      await service.onRemovedByOverturning({ childId, mistakeId, sourceRef, reason: 'OVERTURNED', version: 2 })
      const schedule = await prisma.reviewSchedule.findUniqueOrThrow({ where: { childId_mistakeId: { childId, mistakeId } } })
      expect(schedule.status).toBe('AWAITING')
      expect(schedule.sourceVersion).toBe(4)
    } finally {
      const schedules = await prisma.reviewSchedule.findMany({ where: { childId, mistakeId }, select: { id: true } })
      await prisma.reviewScheduleTransition.deleteMany({ where: { scheduleId: { in: schedules.map((row) => row.id) } } })
      await prisma.reviewSchedule.deleteMany({ where: { childId, mistakeId } })
      await prisma.sourceEligibilityWatermark.deleteMany({ where: { childId, mistakeId } })
    }
  })

  it('较旧暂停迟于恢复到达时，不覆盖较新的有效资格', async () => {
    const childId = newId()
    const mistakeId = newId()
    const sourceRef = { type: 'DIRECT_PHOTO' as const, photoId: newId(), revision: 1 }
    const service = new SchedulesService(prisma, { publish: async () => {} } as never,
      { fetchSnapshot: async () => null } as never)
    try {
      await service.onEligibilityChanged({ childId, mistakeId, sourceRef, state: 'ACTIVE', mistakeEligibility: 'ACTIVE', version: 3 })
      await service.onEligibilityChanged({ childId, mistakeId, sourceRef, state: 'SUSPENDED', mistakeEligibility: 'SUSPENDED', version: 2 })
      await service.onCollected({ childId, mistakeId, sourceRef, subject: 'MATH', collectedAt: new Date().toISOString(), version: 1,
        knowledgePoint: { knowledgePointId: newId(), subject: 'MATH', category: '数与代数', topic: '整数运算', label: '乘法', path: 'MATH/数与代数/整数运算/乘法', gradeBands: [], version: 1 } })
      const schedule = await prisma.reviewSchedule.findUniqueOrThrow({ where: { childId_mistakeId: { childId, mistakeId } } })
      expect(schedule.status).toBe('AWAITING')
      expect(schedule.sourceVersion).toBe(3)
    } finally {
      const schedules = await prisma.reviewSchedule.findMany({ where: { childId, mistakeId }, select: { id: true } })
      await prisma.reviewScheduleTransition.deleteMany({ where: { scheduleId: { in: schedules.map((row) => row.id) } } })
      await prisma.reviewSchedule.deleteMany({ where: { childId, mistakeId } })
      await prisma.sourceEligibilityWatermark.deleteMany({ where: { childId, mistakeId } })
    }
  })

  it('上游短暂不可读时，先到的暂停事件仍阻止后续收录建立可复习计划', async () => {
    const childId = newId()
    const mistakeId = newId()
    const sourceRef = { type: 'DIRECT_PHOTO' as const, photoId: newId(), revision: 1 }
    const service = new SchedulesService(prisma, { publish: async () => {} } as never,
      { fetchSnapshot: async () => null } as never)
    try {
      await service.onEligibilityChanged({ childId, mistakeId, sourceRef, state: 'SUSPENDED', mistakeEligibility: 'SUSPENDED', version: 2 })
      await service.onCollected({ childId, mistakeId, sourceRef, subject: 'MATH', collectedAt: new Date().toISOString(), version: 1,
        knowledgePoint: { knowledgePointId: newId(), subject: 'MATH', category: '数与代数', topic: '整数运算', label: '乘法', path: 'MATH/数与代数/整数运算/乘法', gradeBands: [], version: 1 } })
      const schedule = await prisma.reviewSchedule.findUniqueOrThrow({ where: { childId_mistakeId: { childId, mistakeId } } })
      expect(schedule.status).toBe('SUSPENDED')
      expect(schedule.sourceVersion).toBe(2)
    } finally {
      const schedules = await prisma.reviewSchedule.findMany({ where: { childId, mistakeId }, select: { id: true } })
      await prisma.reviewScheduleTransition.deleteMany({ where: { scheduleId: { in: schedules.map((row) => row.id) } } })
      await prisma.reviewSchedule.deleteMany({ where: { childId, mistakeId } })
      await prisma.sourceEligibilityWatermark.deleteMany({ where: { childId, mistakeId } })
    }
  })
})
