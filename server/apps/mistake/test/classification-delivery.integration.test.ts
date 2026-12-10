/** 分类提交与事件待投递记录同事务，发布故障后可重放。 */
import { afterAll, describe, expect, it, vi } from 'vitest'
import { loadEnv, newId } from '@server/http'
import { PrismaService } from '../src/prisma/prisma.module'
import { ClassificationWorker } from '../src/mistakes/classification-worker.service'
import { KnowledgePointsService } from '../src/mistakes/knowledge-points.service'
import { MistakeWriter } from '../src/mistakes/mistake-writer'
import { createLlmClassifier } from '../src/mistakes/providers/llm-classifier'
import { KNOWLEDGE_POINT_SKELETON, knowledgePointPath } from '../src/mistakes/knowledge-point-skeleton'

loadEnv()
const prisma = new PrismaService()
afterAll(async () => prisma.$disconnect())

describe('分类完成事件恢复', () => {
  it('真实分类适配器解析供应商响应后，经数据库和事件携带已存在知识点', async () => {
    const childId = newId()
    const mistakeId = newId()
    const nodePath = knowledgePointPath(KNOWLEDGE_POINT_SKELETON[0]!)
    const node = await prisma.knowledgePoint.findUniqueOrThrow({ where: { path: nodePath } })
    await prisma.mistakeEntry.create({ data: { id: mistakeId, childId, subject: node.subject, question: '分类样例',
      fingerprint: mistakeId, classificationNextAt: new Date(Date.now() + 86_400_000) } })
    await prisma.mistakeSource.create({ data: { id: newId(), childId, mistakeId, sourceType: 'DIRECT_PHOTO', photoId: newId() } })
    const oldKey = process.env.VISION_API_KEY
    process.env.VISION_API_KEY = 'test-key'
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: {
      content: JSON.stringify({ path: nodePath, confidence: 0.9 }),
    } }] }), { status: 200 })))
    const events: { eventId: string; payload: { knowledgePoint: { knowledgePointId: string } } }[] = []
    const knowledgePoints = new KnowledgePointsService(prisma)
    const writer = new MistakeWriter(prisma, {} as never, knowledgePoints, {} as never, {
      publish: async (event: typeof events[number]) => { events.push(event) },
    } as never)
    const worker = new ClassificationWorker(prisma, knowledgePoints, { kick: async () => {} } as never, writer, createLlmClassifier())
    try {
      await worker.process(mistakeId)
      const saved = await prisma.mistakeEntry.findUniqueOrThrow({ where: { id: mistakeId } })
      const delivery = await prisma.classificationDelivery.findFirstOrThrow({ where: { mistakeId } })
      // publishPendingDeliveries 补发的是全库 pending：共享门禁库里有并行窗口的
      // 外来待投递行时会混进 events，断言只认本题 delivery 的那次发布。
      const ownEvent = events.find((event) => event.eventId === delivery.id)
      expect(saved.classificationStatus).toBe('CLASSIFIED')
      expect(saved.knowledgePointId).toBe(node.id)
      expect(ownEvent?.payload.knowledgePoint.knowledgePointId).toBe(node.id)
      expect(delivery.publishedAt).toBeTruthy()
    } finally {
      vi.unstubAllGlobals()
      if (oldKey === undefined) delete process.env.VISION_API_KEY
      else process.env.VISION_API_KEY = oldKey
      await prisma.classificationDelivery.deleteMany({ where: { mistakeId } })
      await prisma.mistakeSource.deleteMany({ where: { mistakeId } })
      await prisma.mistakeEntry.deleteMany({ where: { id: mistakeId } })
    }
  })

  it('发布失败保留已分类错题与待投递事件，恢复后沿用同一事件标识', async () => {
    const childId = newId()
    const mistakeId = newId()
    const sourceId = newId()
    const node = await prisma.knowledgePoint.findFirstOrThrow()
    await prisma.mistakeEntry.create({ data: {
      id: mistakeId, childId, subject: node.subject, question: '事件重试样例', fingerprint: mistakeId,
      classificationNextAt: new Date(Date.now() + 86_400_000),
    } })
    await prisma.mistakeSource.create({ data: { id: sourceId, childId, mistakeId, sourceType: 'DIRECT_PHOTO', photoId: newId() } })
    let failed = true
    const published: string[] = []
    const worker = new ClassificationWorker(prisma, {
      resolve: async () => ({ knowledgePointId: node.id, subject: node.subject }),
    } as never, { kick: async () => {} } as never, {
      publishCollectOutcome: async (_input: unknown, _id: string, _status: string, delivery: { eventId: string }) => {
        published.push(delivery.eventId)
        if (failed) throw new Error('消息队列不可用')
      },
    } as never, { classify: async () => ({}) } as never)

    try {
      await expect(worker.process(mistakeId)).rejects.toThrow('消息队列不可用')
      const entry = await prisma.mistakeEntry.findUniqueOrThrow({ where: { id: mistakeId } })
      const pending = await prisma.classificationDelivery.findFirstOrThrow({ where: { mistakeId } })
      expect(entry.classificationStatus).toBe('CLASSIFIED')
      expect(entry.knowledgePointId).toBe(node.id)
      expect(pending.publishedAt).toBeNull()
      failed = false
      await worker.publishPendingDeliveries()
      // 同上：外来 pending 行会经过同一个 writer，过滤后只看本题的重发记录。
      expect(published.filter((id) => id === pending.id)).toEqual([pending.id, pending.id])
      expect((await prisma.classificationDelivery.findUniqueOrThrow({ where: { id: pending.id } })).publishedAt).toBeTruthy()
    } finally {
      await prisma.classificationDelivery.deleteMany({ where: { mistakeId } })
      await prisma.mistakeSource.deleteMany({ where: { mistakeId } })
      await prisma.mistakeEntry.deleteMany({ where: { id: mistakeId } })
    }
  })
})
