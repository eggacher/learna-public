/**
 * 写入路径的职责边界：收录不等分类，分类由 ClassificationWorker 异步补齐。
 * 分类器的故障分类（不可用 / 认不出）在 classification-worker.test.ts 验证。
 */
import { describe, expect, it } from 'vitest'
import { MistakeWriter } from '../src/mistakes/mistake-writer'

describe('收录事件区分', () => {
  const input = {
    childId: 'child_1',
    subject: 'MATH',
    knowledgePointId: 'kp_1',
    source: { sourceType: 'GRADING_REPORT', reportId: 'r1', frameId: 'f1', photoId: null, revision: 2 },
  }

  function makeWriterForEvents() {
    const published: { eventType: string; payload: Record<string, unknown> }[] = []
    const prisma = { mistakeEntry: { findUnique: async () => ({ version: 4, collectedAt: new Date('2026-10-31T12:00:00Z') }) } } as never
    const knowledgePoints = {
      findById: async () => ({
        knowledgePointId: 'kp_1',
        subject: 'MATH',
        category: '数与代数',
        topic: '整数运算',
        label: '多位数的乘法',
        path: 'MATH/数与代数/整数运算/多位数的乘法',
        gradeBands: ['PRIMARY_3_6'],
        version: 1,
      }),
    } as never
    const bus = {
      publish: async (envelope: { eventType: string; payload: Record<string, unknown> }) => {
        published.push(envelope)
      },
    } as never
    // 分类已迁出写入器（由 classification worker 负责），构造函数不再收分类器
    const writer = new MistakeWriter(prisma, {} as never, knowledgePoints, {} as never, bus)
    return { writer, published }
  }

  it('首次收录发 mistake-collected，version 取记录版本', async () => {
    const { writer, published } = makeWriterForEvents()
    await writer.publishCollectOutcome(input, 'mst_1', 'COLLECTED')

    expect(published.map((item) => item.eventType)).toEqual(['mistake.mistake-collected.v1'])
    expect(published[0].payload).toMatchObject({ mistakeId: 'mst_1', version: 4, collectedAt: '2026-10-31T12:00:00.000Z' })
  })

  it('移出后重新收录发 mistake-restored，不能当成新错题', async () => {
    const { writer, published } = makeWriterForEvents()
    await writer.publishCollectOutcome(input, 'mst_1', 'RESTORED')

    expect(published.map((item) => item.eventType)).toEqual(['mistake.mistake-restored.v1'])
    expect(published[0].payload).toMatchObject({ mistakeId: 'mst_1', version: 4 })
  })

  it('还没有知识点时不发收录事件：等分类补齐后由 worker 发', async () => {
    const { writer, published } = makeWriterForEvents()
    await writer.publishCollectOutcome({ ...input, knowledgePointId: null }, 'mst_1', 'COLLECTED')

    expect(published).toEqual([])
  })

  it('已收录的题恢复时，即使知识点待识别也要发恢复事件', async () => {
    const { writer, published } = makeWriterForEvents()
    await writer.publishCollectOutcome({ ...input, knowledgePointId: null }, 'mst_1', 'RESTORED')
    expect(published.map((item) => item.eventType)).toEqual(['mistake.mistake-restored.v1'])
  })
})
