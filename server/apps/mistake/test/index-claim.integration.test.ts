/** 判图重排索引时，旧领取者不能覆盖新任务或写入旧内容。 */
import { afterAll, describe, expect, it } from 'vitest'
import { loadEnv, newId } from '@server/http'
import { PrismaService } from '../src/prisma/prisma.module'
import { SemanticIndexService } from '../src/search/index.service'

loadEnv()
const prisma = new PrismaService()
afterAll(async () => prisma.$disconnect())

describe('索引任务领取保护', () => {
  it('旧向量调用失败不能把重新排队的任务覆盖为失败', async () => {
    const rollback = new Error('测试回滚')
    try {
      await prisma.$transaction(async (transaction) => {
        const childId = newId()
        const mistakeId = newId()
        const jobId = newId()
        const point = await transaction.knowledgePoint.findFirstOrThrow()
        await transaction.mistakeEntry.create({ data: {
          id: mistakeId, childId, subject: 'MATH', question: '测试题', fingerprint: mistakeId, knowledgePointId: point.id,
        } })
        await transaction.mistakeIndexJob.create({ data: {
          id: jobId, mistakeId, childId, status: 'PROCESSING', claimOwner: 'old',
          strategyVersion: 'test', model: 'test', dim: 3,
        } })
        const scoped = { mistakeIndexJob: transaction.mistakeIndexJob, mistakeEntry: transaction.mistakeEntry }
        const embedding = {
          model: 'test', dim: 3,
          embed: async () => {
            await transaction.mistakeIndexJob.update({ where: { id: jobId }, data: { status: 'PENDING', claimOwner: null } })
            throw new Error('MISTAKE_EMBEDDING_UNAVAILABLE')
          },
        }
        const index = new SemanticIndexService(scoped as never, embedding as never)
        await index.process(jobId, 'old')
        const job = await transaction.mistakeIndexJob.findUniqueOrThrow({ where: { id: jobId } })
        expect(job.status).toBe('PENDING')
        expect(job.claimOwner).toBeNull()
        throw rollback
      })
    } catch (error) {
      if (error !== rollback) {
        throw error
      }
    }
  })

  it('领取权转移后旧向量结果不能写入语义块', async () => {
    const rollback = new Error('测试回滚')
    try {
      await prisma.$transaction(async (transaction) => {
        const childId = newId()
        const mistakeId = newId()
        const jobId = newId()
        const point = await transaction.knowledgePoint.findFirstOrThrow()
        await transaction.mistakeEntry.create({ data: {
          id: mistakeId, childId, subject: 'MATH', question: '测试题', fingerprint: mistakeId, knowledgePointId: point.id,
        } })
        await transaction.mistakeIndexJob.create({ data: {
          id: jobId, mistakeId, childId, status: 'PROCESSING', claimOwner: 'old',
          strategyVersion: 'test', model: 'test', dim: 3,
        } })
        const scoped = {
          mistakeIndexJob: transaction.mistakeIndexJob,
          mistakeEntry: transaction.mistakeEntry,
          mistakeChunk: transaction.mistakeChunk,
          $transaction: async (callback: (client: typeof transaction) => Promise<unknown>) => callback(transaction),
        }
        const embedding = {
          model: 'test', dim: 3,
          embed: async (inputs: string[]) => {
            await transaction.mistakeIndexJob.update({ where: { id: jobId }, data: { status: 'PROCESSING', claimOwner: 'new' } })
            return inputs.map(() => [0.1, 0.2, 0.3])
          },
        }
        const index = new SemanticIndexService(scoped as never, embedding as never)
        await expect(index.process(jobId, 'old')).rejects.toThrow('MISTAKE_INDEX_CLAIM_LOST')
        expect(await transaction.mistakeChunk.count({ where: { mistakeId } })).toBe(0)
        expect((await transaction.mistakeIndexJob.findUniqueOrThrow({ where: { id: jobId } })).claimOwner).toBe('new')
        throw rollback
      })
    } catch (error) {
      if (error !== rollback) {
        throw error
      }
    }
  })
})
