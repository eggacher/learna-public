/**
 * S8 A 小步：insight 侧 internal 学情投影查询（拍板 #8）。
 * 验的是「证据边界」——数据不足的知识点不进 weakPoints，但计数要如实给。
 * 内部端点不经网关，直接打服务端口 + 内部令牌。
 */
import { describe, expect, it } from 'vitest'
import { newId } from '@server/http'
import { insightDb, internalToken } from './support.mjs'

const insightUrl = process.env.INSIGHT_URL ?? 'http://localhost:3007'

async function requestProjection(childId, token = internalToken) {
  const response = await fetch(`${insightUrl}/internal/children/${childId}/insights/projection`, {
    headers: token ? { 'x-internal-token': token } : {},
  })
  return { status: response.status, body: await response.json() }
}

/** 直接写投影表：分档由 S7 的事件链算好，这里只验「查询怎么读」。 */
async function seedMastery(childId, rows) {
  for (const row of rows) {
    await insightDb.knowledgePointMastery.create({
      data: {
        childId,
        knowledgePointId: newId(),
        subject: row.subject ?? 'MATH',
        category: '数与代数',
        topic: '分数',
        label: row.label,
        level: row.level,
        recentAccuracy: row.recentAccuracy ?? null,
        sampleCount: row.sampleCount,
      },
    })
  }
}

describe('拍板 #8 学情投影：只给有证据的薄弱点', () => {
  it('数据不足不进 weakPoints，但计数如实给出', async () => {
    const childId = newId()
    await seedMastery(childId, [
      { label: '异分母分数加减法', level: 'NEEDS_IMPROVEMENT', recentAccuracy: 0.4, sampleCount: 5 },
      { label: '同分母分数加减法', level: 'CONSOLIDATING', recentAccuracy: 0.75, sampleCount: 4 },
      { label: '分数乘法', level: 'INSUFFICIENT_DATA', sampleCount: 1 },
    ])

    const result = await requestProjection(childId)
    expect(result.status).toBe(200)
    expect(result.body.weakPoints).toHaveLength(2)
    // 最该做的事排前面：掌握度更低的知识点先出现
    expect(result.body.weakPoints[0]).toMatchObject({
      label: '异分母分数加减法',
      level: 'NEEDS_IMPROVEMENT',
      recentAccuracy: 0.4,
      sampleCount: 5,
    })
    expect(result.body.weakPoints.every((point) => point.subject === 'MATH')).toBe(true)
    expect(result.body.totalKnowledgePoints).toBe(3)
    expect(result.body.insufficientDataCount).toBe(1)
    expect(result.body.generatedAt).toBeTruthy()
  })

  it('没有学情数据时给空列表，不编造结论', async () => {
    const childId = newId()
    const result = await requestProjection(childId)
    expect(result.status).toBe(200)
    expect(result.body.weakPoints).toEqual([])
    expect(result.body.totalKnowledgePoints).toBe(0)
    expect(result.body.insufficientDataCount).toBe(0)
  })

  it('没有内部令牌读不到', async () => {
    const childId = newId()
    const result = await requestProjection(childId, '')
    expect(result.status).toBe(401)
  })
})
