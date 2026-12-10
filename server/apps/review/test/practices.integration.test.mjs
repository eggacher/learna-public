/**
 * S30 集成用例：待分类（无知识点）的错题也能建「举一反三」作答。
 *
 * 与 `pending-practice.test.ts` 的分工：那边是 stub 掉 prisma/worker 的单元规约，
 * 这里走真实网关 + 真实收录链路（只是不补分类结果），确认入口真的不再 409，
 * 且落库的 mainKnowledgePoint 为空——出题能否成功不在本条断言范围内。
 */
import { afterAll, describe, expect, it } from 'vitest'
import { collectMistake, makeAccount, makeChild, mistakeDb, request, reviewDb } from './support.mjs'

afterAll(async () => {
  await reviewDb.$disconnect()
  await mistakeDb.$disconnect()
})

describe('举一反三 > 待分类错题', () => {
  it('没有知识点也能创建作答，主要知识点落空', async () => {
    const token = await makeAccount('s30p')
    const childId = await makeChild(token)
    const { mistakeId } = await collectMistake(token, childId, '直三棱柱的底面是什么形状？')
    // collectMistake 为了让调度能建起来，会顺手钉一个知识点；这里退回「分类认不出」的真实形态，
    // 也就是产线上那 12 道错题的状态。改库只影响本用例造的数据。
    await mistakeDb.mistakeEntry.update({
      where: { id: mistakeId },
      data: { classificationStatus: 'UNCLASSIFIED', knowledgePointId: null, classificationReason: 'MODEL_NULL' },
    })

    // 先确认前提成立：这条错题确实还没识别出知识点
    const detail = await request(`/children/${childId}/mistakes/${mistakeId}`, { token })
    expect(detail.status).toBe(200)
    expect(detail.body.knowledgePoint ?? null).toBeNull()

    const created = await request(`/children/${childId}/reviews/practices`, {
      token,
      method: 'POST',
      body: { mistakeId },
      headers: { 'idempotency-key': `s30-${mistakeId}` },
    })
    expect(created.status).toBe(201)
    expect(created.body.practiceId).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/)

    const attempt = await reviewDb.reviewAttempt.findUnique({ where: { id: created.body.practiceId } })
    expect(attempt?.mainKnowledgePoint ?? null).toBeNull()
    expect(attempt?.scheduleId ?? null).toBeNull()
    expect(attempt?.sourceQuestion).toBe('直三棱柱的底面是什么形状？')
  })
})
