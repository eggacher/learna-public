/** 判图补齐与指纹变更使用真实数据库事务，测试结束回滚。 */
import { afterAll, describe, expect, it } from 'vitest'
import { loadEnv, newId } from '@server/http'
import { PrismaService } from '../src/prisma/prisma.module'
import { DiagramWorker } from '../src/mistakes/diagram-worker.service'
import { fingerprintOf } from '../src/mistakes/fingerprint'

loadEnv()
const prisma = new PrismaService()
afterAll(async () => prisma.$disconnect())

describe('带图错题标记补判', () => {
  it('判出含图后更新标记和指纹；未知结果不写成无图', async () => {
    const rollback = new Error('测试回滚')
    try {
      await prisma.$transaction(async (transaction) => {
        const childId = newId()
        const diagramId = newId()
        const unknownId = newId()
        const question = '如图，求阴影面积'
        const point = await transaction.knowledgePoint.findFirstOrThrow()
        for (const [id, stem] of [[diagramId, question], [unknownId, '图像模糊']] as const) {
          await transaction.mistakeEntry.create({ data: {
            id, childId, subject: 'MATH', question: stem,
            fingerprint: fingerprintOf(stem, false), imageStorageKey: `tests/${id}.jpg`,
          } })
        }
        await transaction.mistakeEntry.update({ where: { id: diagramId }, data: { knowledgePointId: point.id } })
        await transaction.mistakeIndexJob.create({ data: {
          id: newId(), mistakeId: diagramId, childId, status: 'READY', strategyVersion: 'test', model: 'test', dim: 3,
        } })
        const scoped = {
          mistakeEntry: transaction.mistakeEntry,
          $transaction: async (callback: (client: typeof transaction) => Promise<unknown>) => callback(transaction),
        }
        let verdict: boolean | null = true
        const kicks: string[] = []
        const worker = new DiagramWorker(
          scoped as never,
          { kick: async (id: string) => { kicks.push(id) } } as never,
          { identity: { strategyVersion: 'test', model: 'test', dim: 3 } } as never,
          { save: async () => undefined } as never,
          { readForModel: async () => ({ content: Buffer.from('test'), contentType: 'image/jpeg' }) } as never,
          { detect: async () => verdict },
        )
        await worker.process(diagramId)
        const detected = await transaction.mistakeEntry.findUniqueOrThrow({ where: { id: diagramId } })
        expect(detected.hasDiagram).toBe(true)
        expect(detected.diagramAssessmentStatus).toBe('CONFIRMED')
        expect(detected.fingerprint).toBe(fingerprintOf(question, true))
        const indexJob = await transaction.mistakeIndexJob.findFirstOrThrow({ where: { mistakeId: diagramId } })
        expect(indexJob.status).toBe('PENDING')
        expect(kicks).toEqual([diagramId])

        verdict = null
        await worker.process(unknownId)
        const unknown = await transaction.mistakeEntry.findUniqueOrThrow({ where: { id: unknownId } })
        expect(unknown.diagramAssessmentStatus).toBe('UNKNOWN')
        expect(unknown.diagramNextAt).not.toBeNull()
        expect(unknown.diagramClaimOwner).toBeNull()
        throw rollback
      })
    } catch (error) {
      if (error !== rollback) {
        throw error
      }
    }
  })

  it('判图期间题面变化或指纹冲突时不写入旧结论', async () => {
    const rollback = new Error('测试回滚')
    try {
      await prisma.$transaction(async (transaction) => {
        const childId = newId()
        const staleId = newId()
        const conflictId = newId()
        const otherId = newId()
        await transaction.mistakeEntry.create({ data: {
          id: staleId, childId, subject: 'MATH', question: '原题',
          fingerprint: fingerprintOf('原题', false), imageStorageKey: `tests/${staleId}.jpg`,
        } })
        await transaction.mistakeEntry.create({ data: {
          id: conflictId, childId, subject: 'MATH', question: '重复题干',
          fingerprint: fingerprintOf('重复题干', false), imageStorageKey: `tests/${conflictId}.jpg`,
        } })
        await transaction.mistakeEntry.create({ data: {
          id: otherId, childId, subject: 'MATH', question: '重复题干', hasDiagram: true,
          diagramAssessmentStatus: 'CONFIRMED', fingerprint: fingerprintOf('重复题干', true),
        } })
        const scoped = {
          mistakeEntry: transaction.mistakeEntry,
          $transaction: async (callback: (client: typeof transaction) => Promise<unknown>) => callback(transaction),
        }
        let changeSource = true
        const worker = new DiagramWorker(
          scoped as never,
          { kick: async () => undefined } as never,
          { identity: { strategyVersion: 'test', model: 'test', dim: 3 } } as never,
          { save: async () => undefined } as never,
          { readForModel: async () => ({ content: Buffer.from('test'), contentType: 'image/jpeg' }) } as never,
          { detect: async () => {
            if (changeSource) {
              await transaction.mistakeEntry.update({ where: { id: staleId }, data: { question: '新题' } })
            }
            return true
          } },
        )
        await worker.process(staleId)
        const stale = await transaction.mistakeEntry.findUniqueOrThrow({ where: { id: staleId } })
        expect(stale.diagramAssessmentStatus).toBe('UNKNOWN')
        expect(stale.hasDiagram).toBe(false)
        changeSource = false
        await worker.process(conflictId)
        const conflict = await transaction.mistakeEntry.findUniqueOrThrow({ where: { id: conflictId } })
        expect(conflict.diagramAssessmentStatus).toBe('UNKNOWN')
        expect(conflict.hasDiagram).toBe(false)
        expect(await transaction.mistakeEntry.count({ where: { childId } })).toBe(3)
        throw rollback
      })
    } catch (error) {
      if (error !== rollback) {
        throw error
      }
    }
  })
})
