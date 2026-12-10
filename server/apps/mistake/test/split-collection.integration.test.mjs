/** INDEPENDENT 题框拆收：只收判错小题、每错项一条；SHARED 与老报告整框收录。 */
import { expect, it } from 'vitest'
import { PrismaService } from '../dist/prisma/prisma.module.js'
import { EligibilityService } from '../dist/mistakes/eligibility.service.js'
import { makeAccount, makeChild, seedGradingReport, reportSource, createCollection, waitForCollection } from './support.mjs'

const prisma = new PrismaService()

it('INDEPENDENT 题框只收判错小题：每错项一条、UNDETERMINED 不收', async () => {
  const token = await makeAccount('split-items')
  const childId = await makeChild(token)
  const seed = await seedGradingReport(childId, [
    {
      result: 'WRONG',
      question: '判断并改正',
      studentAnswer: '2 对 2 错',
      itemRelation: 'INDEPENDENT',
      explanationItems: [
        { label: '第1题', question: '46×19 的积是 4514，对吗？', studentLine: '（√）', verdict: 'CORRECT', detail: '积正确' },
        { label: '第2题', question: '405×67', studentLine: '26335', verdict: 'WRONG', detail: '应为 27135' },
        { label: '第3题', question: '31×470', studentLine: '12680', verdict: 'WRONG', detail: '应为 14570' },
        { label: '第4题', question: '410×60', studentLine: '46000', verdict: 'UNDETERMINED', detail: '涂改看不清' },
      ],
    },
  ])
  const created = await createCollection(token, childId, [reportSource(seed.reportId, seed.frameIds[0])])
  expect(created.status).toBe(201)
  const completed = await waitForCollection(token, childId, created.body.collectionId)
  expect(completed.items[0].status).toBe('COLLECTED')

  try {
    const entries = await prisma.mistakeEntry.findMany({ where: { childId }, include: { sources: true } })
    // 只收两个 WRONG 小题：CORRECT 不收、UNDETERMINED 不收、整框不重复收。
    expect(entries.map((entry) => entry.question).sort()).toEqual(['31×470', '405×67'])
    expect(entries.map((entry) => entry.studentAnswer).sort()).toEqual(['12680', '26335'])
    // 小题 detail 是「这一小题为什么错」，落错因；整题解法不进拆收条目。
    expect(entries.map((entry) => entry.errorReason).sort()).toEqual(['应为 14570', '应为 27135'])
    expect(entries.every((entry) => entry.explanation === '')).toBe(true)
    // 拆收条目来源带小题标签，与整框来源（空串）区分开。
    expect(entries.every((entry) => entry.sources.length === 1 && entry.sources[0].frameItemLabel !== '')).toBe(true)
  } finally {
    await prisma.$disconnect()
  }
})

it('重复收录同一 INDEPENDENT 题框不产生新条目', async () => {
  const token = await makeAccount('split-dup')
  const childId = await makeChild(token)
  const frame = {
    result: 'WRONG',
    question: '口算下列各题',
    studentAnswer: '',
    itemRelation: 'INDEPENDENT',
    explanationItems: [
      { label: '第1题', question: '12×8', studentLine: '86', verdict: 'WRONG', detail: '应为 96' },
    ],
  }
  const seed = await seedGradingReport(childId, [frame])
  const source = reportSource(seed.reportId, seed.frameIds[0])
  const first = await createCollection(token, childId, [source], 'dup-key-1')
  const second = await createCollection(token, childId, [source], 'dup-key-2')
  const done1 = await waitForCollection(token, childId, first.body.collectionId)
  const done2 = await waitForCollection(token, childId, second.body.collectionId)
  expect(done1.items[0].status).toBe('COLLECTED')
  expect(done2.items[0].status).toBe('DUPLICATE')

  try {
    const entries = await prisma.mistakeEntry.findMany({ where: { childId } })
    expect(entries).toHaveLength(1)
  } finally {
    await prisma.$disconnect()
  }
})

it('SHARED 题框（阅读理解型）整框收录，不拆小题', async () => {
  const token = await makeAccount('split-shared')
  const childId = await makeChild(token)
  const seed = await seedGradingReport(childId, [
    {
      result: 'WRONG',
      question: '阅读短文，完成各题',
      studentAnswer: '',
      itemRelation: 'SHARED',
      explanationItems: [
        { label: '第1题', question: '短文的主旨是什么？', studentLine: '', verdict: 'CORRECT', detail: '正确' },
        { label: '第2题', question: '第3段的作用？', studentLine: '', verdict: 'WRONG', detail: '答非所问' },
      ],
    },
  ])
  const created = await createCollection(token, childId, [reportSource(seed.reportId, seed.frameIds[0])])
  const completed = await waitForCollection(token, childId, created.body.collectionId)
  expect(completed.items[0].status).toBe('COLLECTED')

  try {
    const entries = await prisma.mistakeEntry.findMany({ where: { childId } })
    expect(entries).toHaveLength(1)
    expect(entries[0].question).toBe('阅读短文，完成各题')
  } finally {
    await prisma.$disconnect()
  }
})

it('拆收的两条错题随改判事件一起移出', async () => {
  const token = await makeAccount('split-overturn')
  const childId = await makeChild(token)
  const seed = await seedGradingReport(childId, [
    {
      result: 'WRONG',
      question: '口算下列各题',
      studentAnswer: '',
      itemRelation: 'INDEPENDENT',
      explanationItems: [
        { label: '第1题', question: '12×8', studentLine: '86', verdict: 'WRONG', detail: '应为 96' },
        { label: '第2题', question: '405×67', studentLine: '26335', verdict: 'WRONG', detail: '应为 27135' },
      ],
    },
  ])
  const created = await createCollection(token, childId, [reportSource(seed.reportId, seed.frameIds[0])])
  const completed = await waitForCollection(token, childId, created.body.collectionId)
  expect(completed.items[0].status).toBe('COLLECTED')

  const prisma = new PrismaService()
  try {
    // 模型改判正确：整框资格撤销必须连同两条拆收来源一起撤销。
    const service = new EligibilityService(prisma, { publish: async () => {}, subscribe: async () => {} })
    const outcome = await service.onOverturned({ childId, reportId: seed.reportId, frameId: seed.frameIds[0], revision: 2 })
    expect(outcome).toBe('APPLIED')
    const entries = await prisma.mistakeEntry.findMany({ where: { childId }, include: { sources: true } })
    expect(entries).toHaveLength(2)
    // 全部错误证据撤销：两条错题都移出，来源全部 REVOKED。
    expect(entries.every((entry) => entry.status === 'REMOVED_BY_OVERTURNING')).toBe(true)
    expect(entries.every((entry) => entry.sources.every((source) => source.eligibility === 'REVOKED'))).toBe(true)
  } finally {
    await prisma.$disconnect()
  }
})
