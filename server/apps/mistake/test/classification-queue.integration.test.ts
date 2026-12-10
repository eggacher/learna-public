/** 暂停来源的积压不能阻塞仍可分类的错题。 */
import { afterAll, describe, expect, it } from 'vitest'
import { loadEnv, newId } from '@server/http'
import { Prisma } from '../src/generated/client'
import { PrismaService } from '../src/prisma/prisma.module'
import { ClassificationWorker } from '../src/mistakes/classification-worker.service'
import type { ClassificationPort } from '../src/mistakes/classification.port'

loadEnv()
const prisma = new PrismaService()
afterAll(async () => prisma.$disconnect())

describe('待分类队列', () => {
  it('更早的暂停来源不占用批次，仍会处理后面的有效来源', async () => {
    const rollback = new Error('测试完成后回滚')
    try {
      await prisma.$transaction(async (tx) => {
        const childId = newId()
        const ids = Array.from({ length: 4 }, () => newId())
        for (let index = 0; index < ids.length; index += 1) {
          const id = ids[index]!
          await tx.mistakeEntry.create({ data: { id, childId, subject: 'MATH', question: `测试题${index}`, fingerprint: id,
            createdAt: new Date(Date.now() - (4 - index) * 60_000) } })
          await tx.mistakeSource.create({ data: { id: newId(), childId, mistakeId: id, sourceType: 'DIRECT_PHOTO',
            photoId: newId(), eligibility: index < 3 ? 'SUSPENDED' : 'ACTIVE' } })
        }
        // 把真实数据库查询限制在测试孩子，并在事务中回滚，不让运行中的服务看到测试题。
        const scoped = {
          mistakeEntry: {
            findMany: (args: Prisma.MistakeEntryFindManyArgs) => tx.mistakeEntry.findMany({ ...args, where: { ...args.where, childId } }),
            findUnique: (args: Prisma.MistakeEntryFindUniqueArgs) => tx.mistakeEntry.findUnique(args),
            updateMany: (args: Prisma.MistakeEntryUpdateManyArgs) => tx.mistakeEntry.updateMany(args),
          },
          classificationDelivery: { findMany: async () => [] },
        }
        const worker = new ClassificationWorker(scoped as never, {} as never, {} as never, {} as never, {
          classifyDetailed: async () => ({ classification: null, reason: 'MODEL_NULL', response: null, model: 'test' }),
        } as never)
        await worker.pollOnce()
        const eligible = await tx.mistakeEntry.findUniqueOrThrow({ where: { id: ids[3]! } })
        expect(eligible.classificationStatus).toBe('UNCLASSIFIED')
        throw rollback
      })
    } catch (error) {
      if (error !== rollback) throw error
    }
  })

  it('换模型后 MODEL_NULL 旧终态被自动放回重分类队列，同身份则保持不动', async () => {
    const rollback = new Error('测试完成后回滚')
    const identity = 'test-current-model'
    const classifier: ClassificationPort = {
      identity,
      classifyDetailed: async () => ({ classification: null, reason: 'MODEL_NULL', response: null, model: identity }),
    }
    try {
      await prisma.$transaction(async (tx) => {
        const childId = newId()
        const staleId = newId()
        await tx.mistakeEntry.create({ data: { id: staleId, childId, subject: 'MATH', question: '换模型后该重试的题', fingerprint: staleId,
          classificationStatus: 'UNCLASSIFIED', classificationReason: 'MODEL_NULL', classificationModel: 'legacy-model-x',
          classificationAttempts: 3 } })
        await tx.mistakeSource.create({ data: { id: newId(), childId, mistakeId: staleId, sourceType: 'DIRECT_PHOTO',
          photoId: newId(), eligibility: 'ACTIVE' } })
        const sameId = newId()
        await tx.mistakeEntry.create({ data: { id: sameId, childId, subject: 'MATH', question: '同身份不该动的题', fingerprint: sameId,
          classificationStatus: 'UNCLASSIFIED', classificationReason: 'MODEL_NULL', classificationModel: identity,
          classificationAttempts: 3 } })
        await tx.mistakeSource.create({ data: { id: newId(), childId, mistakeId: sameId, sourceType: 'DIRECT_PHOTO',
          photoId: newId(), eligibility: 'ACTIVE' } })
        const scoped = {
          mistakeEntry: {
            findMany: (args: Prisma.MistakeEntryFindManyArgs) => tx.mistakeEntry.findMany({ ...args, where: { ...args.where, childId } }),
            findUnique: (args: Prisma.MistakeEntryFindUniqueArgs) => tx.mistakeEntry.findUnique(args),
            updateMany: (args: Prisma.MistakeEntryUpdateManyArgs) => tx.mistakeEntry.updateMany({ ...args, where: { ...args.where, childId } }),
          },
          classificationDelivery: { findMany: async () => [] },
        }
        const worker = new ClassificationWorker(scoped as never, {} as never, {} as never, {} as never, classifier)
        await worker.pollOnce()

        // 旧身份的题：被重置回 PENDING 后同轮被当前分类器重跑——模型名换成新身份、计数清零后重新累加
        const retried = await tx.mistakeEntry.findUniqueOrThrow({ where: { id: staleId } })
        expect(retried.classificationModel).toBe(identity)
        expect(retried.classificationAttempts).toBe(1)

        // 同身份的「模型认不出」是结论不是故障：没人动它，保持终态与原计数
        const untouched = await tx.mistakeEntry.findUniqueOrThrow({ where: { id: sameId } })
        expect(untouched.classificationStatus).toBe('UNCLASSIFIED')
        expect(untouched.classificationAttempts).toBe(3)
        throw rollback
      })
    } catch (error) {
      if (error !== rollback) throw error
    }
  })
})
