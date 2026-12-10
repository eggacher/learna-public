/** S30：待分类错题也能出同款新题——出题以原题为输入，知识点只作参考。 */
import { describe, expect, it } from 'vitest'
import { PracticesService } from '../src/reviews/practices.service'

describe('待分类错题练习', () => {
  it('没有知识点也能创建作答，主要知识点留空', async () => {
    const created: { mainKnowledgePoint?: unknown; sourceQuestion?: unknown }[] = []
    const prisma = {
      reviewAttempt: {
        findFirst: async () => null,
        create: async ({ data }: { data: { mainKnowledgePoint?: unknown; sourceQuestion?: unknown } }) => {
          created.push(data)
        },
      },
    }
    const snapshots = { fetchSnapshot: async () => ({
      status: 'ACTIVE', eligibility: 'ACTIVE', question: '直三棱柱的底面是什么形状？', knowledgePoint: null,
    }) }
    const worker = { kick: async () => undefined }
    const service = new PracticesService(prisma as never, snapshots as never, worker as never)

    await expect(service.create('child', { mistakeId: 'mistake' }, 'key')).resolves.toMatchObject({ status: 'GENERATING' })
    expect(created).toHaveLength(1)
    expect(created[0].mainKnowledgePoint).toBeNull()
    expect(created[0].sourceQuestion).toBe('直三棱柱的底面是什么形状？')
  })

  it('申诉中的错题仍不出新题', async () => {
    const prisma = { reviewAttempt: { findFirst: async () => null, create: async () => { throw new Error('不得创建') } } }
    const snapshots = { fetchSnapshot: async () => ({
      status: 'ACTIVE', eligibility: 'SUSPENDED', question: '任意题', knowledgePoint: null,
    }) }
    const service = new PracticesService(prisma as never, snapshots as never, {} as never)
    await expect(service.create('child', { mistakeId: 'mistake' }, 'key')).rejects.toMatchObject({
      type: 'REVIEW_MISTAKE_NOT_FOUND',
    })
  })
})
