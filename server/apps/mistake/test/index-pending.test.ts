/** 待分类错题在索引重建期间不得被误标为已完成。 */
import { describe, expect, it } from 'vitest'
import { SemanticIndexService } from '../src/search/index.service'

describe('待分类题的索引', () => {
  it('旧任务遇到待分类题时允许分类完成后重新排队', async () => {
    const updates: unknown[] = []
    const prisma = {
      mistakeIndexJob: {
        findUnique: async () => ({ id: 'job', mistakeId: 'mistake' }),
        updateMany: async (input: unknown) => { updates.push(input) },
      },
      mistakeEntry: {
        findUnique: async () => ({ status: 'ACTIVE', knowledgePoint: null, question: '题目', studentAnswer: '', explanation: '', hasDiagram: false }),
      },
    }
    const service = new SemanticIndexService(prisma as never, {} as never)

    await expect(service.process('job')).resolves.toEqual({ status: 'SKIPPED' })
    expect(updates).toEqual([expect.objectContaining({ data: expect.objectContaining({
      status: 'FAILED', errorCode: 'MISTAKE_CLASSIFICATION_PENDING',
    }) })])
  })
})
