/**
 * 分类与收录解耦后的故障分类：模型不可用与「认不出」必须区分——
 * 前者是可重试故障（退避后再来），后者是结论（落终态，不再重试）。
 * 两种情况都不能丢题：题目留在库里，带原因可追溯。
 */
import { describe, expect, it } from 'vitest'
import { ClassificationWorker } from '../src/mistakes/classification-worker.service'

const entry = {
  id: 'mst_1',
  childId: 'child_1',
  question: '12 × 8 = ▢',
  subject: 'MATH',
  classificationAttempts: 1,
  sources: [{ sourceType: 'GRADING_REPORT', reportId: 'r1', frameId: 'f1', photoId: null, revision: 1, eligibility: 'ACTIVE' }],
}

/** 记录每次 updateMany 的 data，用来断言落库字段；claim 那次返回命中 1 条。 */
function makePrisma(overrides: { claimCount?: number; entry?: unknown; sourceInactiveAtCommit?: boolean } = {}) {
  const writes: Record<string, unknown>[] = []
  const deliveries: Record<string, unknown>[] = []
  let classified = false
  let call = 0
  const prisma = {
    mistakeEntry: {
      updateMany: async ({ data }: { data: Record<string, unknown> }) => {
        writes.push(data)
        call += 1
        // 第一次 updateMany 是抢锁；给 0 表示被别人抢走
        if (call === 1) return { count: overrides.claimCount ?? 1 }
        if (data.classificationStatus === 'CLASSIFIED') classified = true
        return { count: 1 }
      },
      findUnique: async ({ select }: { select?: { status?: boolean } }) => select?.status
        ? { status: 'ACTIVE', knowledgePointId: classified ? 'kp_1' : null }
        : overrides.entry ?? entry,
      findUniqueOrThrow: async () => ({ version: 2, collectedAt: new Date('2026-10-31T12:00:00Z') }),
      findMany: async () => [],
    },
    classificationDelivery: {
      create: async ({ data }: { data: Record<string, unknown> }) => { deliveries.push({ ...data, publishedAt: null }) },
      findMany: async () => deliveries.filter((row) => !row.publishedAt),
      updateMany: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const row = deliveries.find((item) => item.id === where.id)
        if (row) Object.assign(row, data)
        return { count: row ? 1 : 0 }
      },
    },
    mistakeSource: { findFirst: async () => overrides.sourceInactiveAtCommit ? null : entry.sources[0] },
    $transaction: async (callback: (tx: unknown) => Promise<unknown>) => callback(prisma),
  } as never
  return { prisma, writes, deliveries }
}

function makeWorker(options: {
  classifier: unknown
  prisma?: unknown
  resolvedNode?: unknown
}) {
  const published: { mistakeId: string }[] = []
  const kicked: string[] = []
  const knowledgePoints = { resolve: async () => (options.resolvedNode === undefined ? { knowledgePointId: 'kp_1', subject: 'MATH' } : options.resolvedNode) } as never
  const index = { kick: async (mistakeId: string) => { kicked.push(mistakeId) } } as never
  const writer = { publishCollectOutcome: async (_input: unknown, mistakeId: string) => { published.push({ mistakeId }) } } as never
  const { prisma, writes } = (options.prisma as { prisma: unknown; writes: Record<string, unknown>[] } | undefined) ?? makePrisma()
  const worker = new ClassificationWorker(prisma as never, knowledgePoints, index, writer, options.classifier as never)
  return { worker, published, kicked, writes }
}

describe('分类成功', () => {
  it('模型运行期间来源被暂停时不提交分类，保留后续恢复机会', async () => {
    const prisma = makePrisma({ sourceInactiveAtCommit: true })
    const { worker, writes, published } = makeWorker({ prisma, classifier: {
      classifyDetailed: async () => ({ classification: {}, reason: null, response: '{}', model: 'test' }),
    } })
    await worker.process('mst_1')
    expect(writes.at(-1)).toMatchObject({ classificationReason: 'SOURCE_NOT_ACTIVE', classificationClaimOwner: null })
    expect(published).toEqual([])
    expect(prisma.deliveries).toHaveLength(0)
  })

  it('事件发布异常时仍登记索引，且不把分类成功误记为模型故障', async () => {
    const { prisma, writes, deliveries } = makePrisma()
    const kicked: string[] = []
    let publishAttempts = 0
    const worker = new ClassificationWorker(
      prisma,
      { resolve: async () => ({ knowledgePointId: 'kp_1', subject: 'MATH' }) } as never,
      { kick: async (id: string) => { kicked.push(id) } } as never,
      { publishCollectOutcome: async () => { publishAttempts += 1; if (publishAttempts === 1) throw new Error('事件总线不可用') } } as never,
      { classifyDetailed: async () => ({ classification: {}, reason: null, response: '{}', model: 'test' }) } as never,
    )

    await expect(worker.process('mst_1')).rejects.toThrow('事件总线不可用')
    expect(writes.at(-1)).toMatchObject({ classificationStatus: 'CLASSIFIED', classificationReason: null })
    expect(kicked).toEqual(['mst_1'])
    expect(deliveries[0]?.publishedAt).toBeNull()
    await worker.pollOnce()
    expect(publishAttempts).toBe(2)
    expect(deliveries[0]?.publishedAt).toBeInstanceOf(Date)
  })

  it('挂上知识点、标为已分类，并补发收录事件与建索引', async () => {
    const { worker, published, kicked, writes } = makeWorker({
      classifier: {
        classifyDetailed: async () => ({
          classification: { subject: 'MATH', category: '数与代数', topic: '整数运算', label: '多位数的乘法', classifierVersion: 'test' },
          reason: null,
          response: '{}',
          model: 'test-model',
        }),
      },
    })

    await worker.process('mst_1')

    expect(writes.at(-1)).toMatchObject({ classificationStatus: 'CLASSIFIED', knowledgePointId: 'kp_1', classificationReason: null })
    expect(published).toEqual([{ mistakeId: 'mst_1' }])
    expect(kicked).toEqual(['mst_1'])
  })

  it('模型给了结果但知识点树里找不到时不标记已分类', async () => {
    const { worker, published, kicked, writes } = makeWorker({
      classifier: {
        classifyDetailed: async () => ({
          classification: { subject: 'MATH', category: '数与代数', topic: '整数运算', label: '不存在的节点', classifierVersion: 'test' },
          reason: 'NODE_NOT_FOUND',
          response: '{}',
          model: 'test-model',
        }),
      },
      resolvedNode: null,
    })

    await worker.process('mst_1')

    // 知识点树里没有这个节点：模型已经给了答案，重试不会变，按认不出收口
    expect(writes.at(-1)).toMatchObject({
      classificationStatus: 'UNCLASSIFIED',
      classificationReason: 'NODE_NOT_FOUND',
    })
    expect(published).toEqual([])
    expect(kicked).toEqual([])
  })
})

describe('分类器故障分类', () => {
  it('模型抛错记为 CLASSIFIER_UNAVAILABLE，题目保留并排下次重试', async () => {
    const { worker, published, writes } = makeWorker({
      classifier: { classifyDetailed: async () => { throw new Error('MISTAKE_CLASSIFIER_NOT_CONFIGURED') } },
    })

    await worker.process('mst_1')

    const write = writes.at(-1) as Record<string, unknown>
    expect(write).toMatchObject({ classificationReason: 'CLASSIFIER_UNAVAILABLE' })
    // 退避必须排到未来，否则失败会退化成死循环空转
    expect((write.classificationNextAt as Date).getTime()).toBeGreaterThan(Date.now())
    // 可重试故障不能判终态：模型恢复后这道题还要能自己好起来
    expect(write).not.toHaveProperty('classificationStatus')
    expect(published).toEqual([])
  })

  it('模型认不出：落终态 UNCLASSIFIED，不再排退避（认不出不是故障）', async () => {
    const { worker, published, writes } = makeWorker({
      classifier: {
        classifyDetailed: async () => ({ classification: null, reason: 'MODEL_NULL', response: '{"path":null}', model: 'test-model' }),
      },
    })

    await worker.process('mst_1')

    const write = writes.at(-1) as Record<string, unknown>
    expect(write).toMatchObject({
      classificationStatus: 'UNCLASSIFIED',
      classificationReason: 'MODEL_NULL',
      // 终态要清干净领取痕迹，否则轮询会把它当成被占用的活一直跳过
      classificationClaimedAt: null,
      classificationClaimOwner: null,
      classificationNextAt: null,
    })
    expect(published).toEqual([])
  })

  it('模型输出格式坏了仍算可重试：退避后再来，不判认不出', async () => {
    const { worker, writes } = makeWorker({
      classifier: {
        classifyDetailed: async () => ({ classification: null, reason: 'INVALID_JSON', response: '不是 JSON', model: 'test-model' }),
      },
    })

    await worker.process('mst_1')

    const write = writes.at(-1) as Record<string, unknown>
    expect(write).toMatchObject({ classificationReason: 'INVALID_JSON' })
    expect(write).not.toHaveProperty('classificationStatus')
    expect((write.classificationNextAt as Date).getTime()).toBeGreaterThan(Date.now())
  })
})

describe('候选知识点提示', () => {
  it('来源都暂停时不调用模型，保留任务等待来源恢复', async () => {
    let calls = 0
    const prisma = makePrisma({ entry: { ...entry, sources: [{ ...entry.sources[0], eligibility: 'SUSPENDED' }] } })
    const { worker, writes, published } = makeWorker({ prisma, classifier: {
      classifyDetailed: async () => { calls += 1; return { classification: null, reason: 'MODEL_NULL', response: null, model: 'test' } },
    } })
    await worker.process('mst_1')
    expect(calls).toBe(0)
    expect(writes.at(-1)).toMatchObject({ classificationReason: 'SOURCE_NOT_ACTIVE', classificationClaimOwner: null })
    expect(published).toEqual([])
  })

  it('把有效来源上的候选名交给分类器（批改侧的知识点只作提示）', async () => {
    const seen: unknown[] = []
    const prisma = makePrisma({
      entry: {
        ...entry,
        sources: [
          { ...entry.sources[0], eligibility: 'SUSPENDED', knowledgePointHint: '申诉中的旧候选' },
          { ...entry.sources[0], id: 'f2', eligibility: 'ACTIVE', knowledgePointHint: '整式加减' },
        ],
      },
    })
    const { worker } = makeWorker({
      classifier: {
        classifyDetailed: async (input: unknown) => {
          seen.push(input)
          return { classification: null, reason: 'MODEL_NULL', response: '{}', model: 'test-model' }
        },
      },
      prisma,
    })

    await worker.process('mst_1')

    // 只认有效来源的提示：被暂停/撤销来源的候选名不能影响分类
    expect(seen[0]).toMatchObject({ candidateHint: '整式加减', question: '12 × 8 = ▢', subject: 'MATH' })
  })

  it('来源没给候选名时 hint 为 null，不让分类器拿到空串', async () => {
    const seen: unknown[] = []
    const { worker } = makeWorker({
      classifier: {
        classifyDetailed: async (input: unknown) => {
          seen.push(input)
          return { classification: null, reason: 'NO_CANDIDATES', response: '{}', model: 'test-model' }
        },
      },
    })

    await worker.process('mst_1')

    expect(seen[0]).toMatchObject({ candidateHint: null })
  })
})

describe('领取纪律', () => {
  it('已撤销的旧分类待投递事件不再发布', async () => {
    const database = makePrisma()
    database.deliveries.push({ id: 'event_1', mistakeId: 'mst_1', knowledgePointId: 'kp_old', publishedAt: null })
    const { worker, published } = makeWorker({ prisma: database, classifier: {} })
    await worker.publishPendingDeliveries()
    expect(published).toEqual([])
    expect(database.deliveries[0]?.publishedAt).toBeInstanceOf(Date)
  })

  it.each(['CLASSIFIER_QUOTA_EXHAUSTED', 'CLASSIFIER_AUTH_FAILED'])('%s 后整批暂停，人工恢复后可重试', async (reason) => {
    let calls = 0
    const { prisma } = makePrisma()
    const database = prisma as unknown as { mistakeEntry: { findMany: () => Promise<{ id: string }[]> } }
    database.mistakeEntry.findMany = async () => [{ id: 'mst_1' }, { id: 'mst_2' }]
    const { worker } = makeWorker({ prisma: { prisma, writes: [] }, classifier: {
      classifyDetailed: async () => {
        calls += 1
        return { classification: null, reason, response: null, model: 'test' }
      },
    } })
    await worker.pollOnce()
    await worker.pollOnce()
    expect(calls).toBe(1)
    worker.resumeProvider()
    await worker.pollOnce()
    expect(calls).toBe(2)
  })

  it('题目已被别的实例领走时不动它', async () => {
    const prisma = makePrisma({ claimCount: 0 })
    const { worker, published, writes } = makeWorker({
      classifier: { classifyDetailed: async () => ({ classification: null, reason: 'NODE_NOT_FOUND', response: null, model: 'test' }) },
      prisma,
    })

    await worker.process('mst_1')

    // 只有抢锁那一次写入，没有后续分类结果覆盖
    expect(writes).toHaveLength(1)
    expect(published).toEqual([])
  })
})
