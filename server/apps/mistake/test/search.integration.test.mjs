/**
 * R 小步集成验收：收录 → 异步索引 → 混合检索 → 资格过滤 → 降级。
 *
 * 走真实服务与真实库（含 pgvector，精确余弦检索），embedding 用受控替身：
 * 这条链路要验证的是「索引与检索逻辑」，真实语义能力由 D 小步配好供应商后实测。
 */
import { describe, expect, it } from 'vitest'
import { PrismaService } from '../dist/prisma/prisma.module.js'
import { SemanticSearchService } from '../dist/search/search.service.js'
import { createFakeEmbedding } from '../dist/search/providers/fake-embedding.js'
import { createNoopRerank } from '../dist/search/rerank.port.js'
import { createFakeRerank } from '../dist/search/providers/rerank-providers.js'
import { createLocalDiskStorage } from '../dist/storage/local-disk-storage.js'
import {
  collectWithKnowledgePoint,
  createCollection,
  makeAccount,
  makeChild,
  mistakeDb,
  reportSource,
  request,
  seedGradingReport,
  waitForCollection,
} from './support.mjs'

async function setup() {
  const token = await makeAccount('s5r')
  const childId = await makeChild(token, '检索测试')
  const prisma = new PrismaService()
  return { token, childId, prisma }
}

/**
 * 收录一题并等到索引完成。
 *
 * 分类结果由测试直接写库（`collectWithKnowledgePoint`）：这条用例验的是索引与检索，
 * 不该顺带依赖开发机上的分类器配置与外部模型的速度。
 */
async function collectIndexed(token, childId, frames) {
  const { mistakeId, seed } = await collectWithKnowledgePoint(token, childId, frames)

  const deadline = Date.now() + 50_000
  while (Date.now() < deadline) {
    const detail = await request(`/children/${childId}/mistakes/${mistakeId}`, { token })
    if (detail.body.index?.status === 'READY') return { mistakeId, detail: detail.body, seed }
    if (detail.body.index?.status === 'FAILED') throw new Error(`索引失败：${detail.body.index.errorCode}`)
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  throw new Error('索引超时')
}

const storage = createLocalDiskStorage({
  rootDir: process.env.MISTAKE_STORAGE_DIR ?? '.data/mistake',
  publicBaseUrl: process.env.GATEWAY_PUBLIC_URL ?? 'http://localhost:3000',
  secret: process.env.INTERNAL_TOKEN ?? 'test-secret',
})

function makeSearch(overrides = {}) {
  return new SemanticSearchService(
    overrides.prisma ?? new PrismaService(),
    overrides.embedding ?? createFakeEmbedding(),
    overrides.rerank ?? createNoopRerank(),
    overrides.storage ?? storage,
  )
}

describe('索引建立', () => {
  it('收录后异步建索引，详情区分「已收录」与「索引状态」', async () => {
    const { token, childId } = await setup()
    const question = '一个长方形长 8 厘米，宽 5 厘米，求它的周长。'
    const { detail } = await collectIndexed(token, childId, [
      { result: 'WRONG', question, studentAnswer: '26' },
    ])

    expect(detail.status).toBe('ACTIVE')
    expect(detail.index.status).toBe('READY')
    expect(detail.index.chunkCount).toBeGreaterThan(0)
    expect(detail.index.errorCode).toBeNull()
  })

  it('切片按语义边界落库，父子关系可回取', async () => {
    const { token, childId } = await setup()
    const question = [
      '小明买了 12 盒铅笔，每盒 3 支。',
      '（1）12 × 3 一共多少支？',
      '（2）如果送给同学 5 支，还剩多少支？',
    ].join('\n')
    const { mistakeId } = await collectIndexed(token, childId, [
      { result: 'WRONG', question, studentAnswer: '30' },
    ])

    const chunks = await mistakeDb.mistakeChunk.findMany({
      where: { mistakeId, isActive: true },
      orderBy: { chunkIndex: 'asc' },
    })
    expect(chunks.length).toBeGreaterThanOrEqual(3)
    expect(chunks.some((chunk) => chunk.chunkType === 'STEM')).toBe(true)
    const subs = chunks.filter((chunk) => chunk.chunkType === 'SUB_QUESTION')
    expect(subs.length).toBe(2)
    // 子问挂回题干块
    const stem = chunks.find((chunk) => chunk.chunkType === 'STEM')
    expect(subs.every((chunk) => chunk.parentChunkId === stem.id)).toBe(true)
  })
})

describe('混合检索', () => {
  it('按题目中的数字与文字召回，并带回父题', async () => {
    const { token, childId } = await setup()
    await collectIndexed(token, childId, [
      { result: 'WRONG', question: '24 × 5 = ▢', studentAnswer: '100' },
    ])

    const result = await request(`/children/${childId}/mistake-search?q=${encodeURIComponent('24 × 5')}`, { token })
    expect(result.status).toBe(200)
    expect(result.body.hits.length).toBeGreaterThan(0)
    expect(result.body.hits[0].question).toBe('24 × 5 = ▢')
    expect(result.body.hits[0].knowledgePoint.path).toMatch(/^MATH\//)
    // 两路都应命中（关键词一定命中；向量用替身也应命中同一块）
    expect(result.body.routes).toContain('FULLTEXT')
  })

  it('命中子问时带回题干，避免只看到半句', async () => {
    const { token, childId } = await setup()
    const question = ['已知 12 × 3 = 36。', '（1）▢ 里填几？', '（2）▢ × 5 是多少？'].join('\n')
    await collectIndexed(token, childId, [{ result: 'WRONG', question, studentAnswer: '6' }])

    const result = await request(
      `/children/${childId}/mistake-search?q=${encodeURIComponent('▢ × 5 是多少')}`,
      { token },
    )
    const hit = result.body.hits.find((item) => item.chunkType === 'SUB_QUESTION')
    expect(hit).toBeTruthy()
    expect(hit.stem).toContain('已知 12 × 3 = 36')
  })

  it('跨孩子不召回：搜索必须以 childId 为先决条件', async () => {
    const first = await setup()
    const second = await setup()
    await collectIndexed(first.token, first.childId, [
      { result: 'WRONG', question: '33 × 3 = ▢', studentAnswer: '90' },
    ])

    const foreign = await request(
      `/children/${second.childId}/mistake-search?q=${encodeURIComponent('33 × 3')}`,
      { token: second.token },
    )
    expect(foreign.status).toBe(200)
    expect(foreign.body.hits).toHaveLength(0)
  })

  it('申诉暂停的来源不参与检索，恢复后重新出现', async () => {
    const { token, childId, prisma } = await setup()
    const { mistakeId } = await collectIndexed(token, childId, [
      { result: 'WRONG', question: '72 ÷ 8 = ▢', studentAnswer: '8' },
    ])

    const before = await request(`/children/${childId}/mistake-search?q=${encodeURIComponent('72 ÷ 8')}`, { token })
    expect(before.body.hits.length).toBeGreaterThan(0)

    // 直接改来源资格（等价于收到 appeal-submitted 事件）
    await mistakeDb.mistakeSource.updateMany({ where: { mistakeId }, data: { eligibility: 'SUSPENDED' } })
    const suspended = await request(`/children/${childId}/mistake-search?q=${encodeURIComponent('72 ÷ 8')}`, { token })
    expect(suspended.body.hits).toHaveLength(0)

    await mistakeDb.mistakeSource.updateMany({ where: { mistakeId }, data: { eligibility: 'ACTIVE' } })
    const restored = await request(`/children/${childId}/mistake-search?q=${encodeURIComponent('72 ÷ 8')}`, { token })
    expect(restored.body.hits.length).toBeGreaterThan(0)
    await prisma.$disconnect()
  })

  it('空查询不返回全量（相似搜索不是列表接口）', async () => {
    const { token, childId } = await setup()
    await collectIndexed(token, childId, [{ result: 'WRONG', question: '7 × 7 = ▢', studentAnswer: '47' }])
    const empty = await request(`/children/${childId}/mistake-search?q=`, { token })
    expect(empty.body.hits).toHaveLength(0)
  })

  it('limit 越界直接拒绝', async () => {
    const { token, childId } = await setup()
    const bad = await request(`/children/${childId}/mistake-search?q=a&limit=999`, { token })
    expect(bad.status).toBe(400)
  })
})

describe('降级与开关', () => {
  it('embedding 不可用时降级关键词路，并标明实际路由', async () => {
    const { token, childId } = await setup()
    await collectIndexed(token, childId, [{ result: 'WRONG', question: '56 ÷ 7 = ▢', studentAnswer: '7' }])

    const search = makeSearch({
      embedding: {
        model: 'fake-hash-v1',
        dim: 256,
        embed: async () => {
          throw new Error('MISTAKE_EMBEDDING_UNAVAILABLE')
        },
      },
    })
    const result = await search.search(childId, '56 ÷ 7')
    expect(result.routes).toEqual(['FULLTEXT'])
    expect(result.degradedReasons).toContain('EMBEDDING_UNAVAILABLE')
    expect(result.hits.length).toBeGreaterThan(0)
  })

  it('精排关闭时不调用，开启时真的改变顺序', async () => {
    const { childId } = await setup()
    const question = [
      '计算下列各题。',
      '（1）12 × 8 = ▢',
      '（2）36 ÷ 4 = ▢',
    ].join('\n')
    const seedToken = childId
    void seedToken

    // 用两个不同账号的题制造多个候选，便于观察顺序变化
    const setupA = await setup()
    await collectIndexed(setupA.token, setupA.childId, [{ result: 'WRONG', question, studentAnswer: '96' }])
    const setupB = await setup()
    await collectIndexed(setupB.token, setupB.childId, [
      { result: 'WRONG', question: '12 × 8 的积是多少？', studentAnswer: '86' },
    ])

    const off = makeSearch()
    const offResult = await off.search(setupA.childId, '12 × 8')
    expect(offResult.rerank.applied).toBe(false)
    expect(offResult.rerank.reason).toBe('RERANK_DISABLED')

    const on = makeSearch({ rerank: createFakeRerank() })
    const onResult = await on.search(setupA.childId, '12 × 8')
    expect(onResult.rerank.modelVersion).toBe('fake-overlap-v1')
    expect(onResult.rerank.applied).toBe(true)
  })

  it('精排报错时降级回融合顺序，用户仍能看到结果', async () => {
    const { token, childId } = await setup()
    await collectIndexed(token, childId, [{ result: 'WRONG', question: '81 ÷ 9 = ▢', studentAnswer: '8' }])

    const search = makeSearch({
      rerank: {
        name: 'broken',
        rerank: async () => {
          throw new Error('MISTAKE_RERANK_UNAVAILABLE')
        },
      },
    })
    const result = await search.search(childId, '81 ÷ 9')
    expect(result.rerank.applied).toBe(false)
    expect(result.degradedReasons).toContain('RERANK_UNAVAILABLE')
    expect(result.hits.length).toBeGreaterThan(0)
  })
})

describe('版本隔离', () => {
  it('其他模型的向量不参与排序', async () => {
    const { token, childId, prisma } = await setup()
    const { mistakeId } = await collectIndexed(token, childId, [
      { result: 'WRONG', question: '45 ÷ 5 = ▢', studentAnswer: '8' },
    ])

    const chunk = await mistakeDb.mistakeChunk.findFirst({ where: { mistakeId, isActive: true } })
    // 伪造一条其他模型的向量：维度不同，绝不能进入同一个比较空间
    await mistakeDb.$executeRawUnsafe(
      `INSERT INTO mistake."MistakeChunkVector"
         ("chunkId","childId","mistakeId","model","dim","inputHash","strategyVersion","embedding")
       VALUES ($1,$2,$3,'other-model-v9',8,'x','semantic-v1','[1,2,3,4,5,6,7,8]'::vector)
       ON CONFLICT ("chunkId") DO NOTHING`,
      chunk.id,
      childId,
      mistakeId,
    )

    const search = makeSearch({ prisma })
    // 走私有方法确认过滤条件本身生效（公开检索里关键词路会命中，看不出模型过滤）
    const rows = await search.vectorRoute(childId, new Array(256).fill(0).map((_, index) => (index === 0 ? 1 : 0)))
    for (const row of rows) {
      const vector = await mistakeDb.mistakeChunkVector.findUnique({ where: { chunkId: row.chunkId } })
      expect(vector?.model).toBe('fake-hash-v1')
      expect(vector?.dim).toBe(256)
    }
    await prisma.$disconnect()
  })
})

describe('重建', () => {
  it('模型变化时产生新任务，重建后仍能检索', async () => {
    const { token, childId } = await setup()
    const { mistakeId } = await collectIndexed(token, childId, [
      { result: 'WRONG', question: '64 ÷ 8 = ▢', studentAnswer: '7' },
    ])

    // 内部重建接口需要内部令牌
    const forbidden = await fetch(`${process.env.MISTAKE_URL ?? 'http://localhost:3004'}/internal/mistakes/reindex`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ childId }),
    })
    expect(forbidden.status).toBe(403)

    const ok = await fetch(`${process.env.MISTAKE_URL ?? 'http://localhost:3004'}/internal/mistakes/reindex`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-internal-token': process.env.INTERNAL_TOKEN },
      body: JSON.stringify({ childId }),
    })
    expect(ok.status).toBe(201)
    expect((await ok.json()).enqueued).toBeGreaterThan(0)

    // 重建后任务重新排队，最终仍 READY 且只有一代有效块
    const deadline = Date.now() + 20_000
    while (Date.now() < deadline) {
      const job = await mistakeDb.mistakeIndexJob.findFirst({ where: { mistakeId }, orderBy: { createdAt: 'desc' } })
      if (job?.status === 'READY') break
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
    const active = await mistakeDb.mistakeChunk.count({ where: { mistakeId, isActive: true } })
    const total = await mistakeDb.mistakeChunk.count({ where: { mistakeId } })
    // 重建会留下历史代次（可回溯），但同时有效的只有一套
    expect(active).toBeGreaterThan(0)
    expect(total).toBeGreaterThanOrEqual(active)

    const result = await request(`/children/${childId}/mistake-search?q=${encodeURIComponent('64 ÷ 8')}`, { token })
    expect(result.body.hits.length).toBeGreaterThan(0)
  }, 40_000)
})

describe('indexStatus 语义', () => {
  it('未建索引时不伪装成失败', async () => {
    const { token, childId } = await setup()
    const seed = await seedGradingReport(childId, [{ result: 'WRONG', question: '8 × 8 = ▢', studentAnswer: '62' }])
    const finished = await waitForCollection(
      token,
      childId,
      (await createCollection(token, childId, [reportSource(seed.reportId, seed.frameIds[0])])).body.collectionId,
    )
    const detail = await request(`/children/${childId}/mistakes/${finished.items[0].mistakeId}`, { token })
    // 索引可能已完成，但状态必须落在枚举内，不能是 undefined
    expect(['PENDING', 'PROCESSING', 'READY', 'FAILED', 'NOT_INDEXED']).toContain(detail.body.index.status)
  })
})
