/**
 * S13 E3 在线指标集成：确认页修改率埋点（实际改动才置位）+ 三服务统计端点联通。
 * 口径：修改率 = 被家长实际改过的资料 / 已确认资料；采纳率/完成率跨服务分端点提供。
 */
import { afterAll, describe, expect, it } from 'vitest'
import { fixtures, makeAccount, makeChild, uploadMaterials, waitForMaterial, materialDb, materialUrl } from './support.mjs'

const INTERNAL = { 'x-internal-token': process.env.INTERNAL_TOKEN ?? 'dev-internal-change-me' }
const GW = process.env.GATEWAY_URL ?? 'http://localhost:3000'

async function getJson(url, headers = INTERNAL) {
  const response = await fetch(url, { headers })
  return { status: response.status, body: await response.json() }
}

afterAll(async () => {
  await materialDb.$disconnect()
})

describe('S13 E3 在线指标（修改率埋点 + 统计端点）', () => {
  let token = ''
  let childId = ''
  let materialId = ''

  it('准备：上传并进入 DRAFT', async () => {
    token = await makeAccount('s13stats')
    childId = await makeChild(token)
    const uploaded = await uploadMaterials(token, childId, [
      { name: '单词表.txt', content: '# Unit 1 Greetings\nhello: 你好\nbye: 再见\n', type: 'text/plain' },
    ])
    materialId = uploaded.body.materials[0].id
    const detail = await waitForMaterial(token, childId, materialId)
    expect(detail.status).toBe('DRAFT')
  })

  it('照原样保存不算修改；实际改 kind 才置位 draftEdited', async () => {
    // 先取草稿原始形态，照原样 PATCH 回去
    const before = await getJson(`${GW}/api/v1/children/${childId}/materials/${materialId}`, {
      authorization: `Bearer ${token}`,
    })
    expect(before.status).toBe(200)
    const section = before.body.sections[0]
    const entry = section.entries[0]

    // 照原样保存：同 kind、同 payload（走的是「无实质变更」路径）
    const noop = await fetch(`${GW}/api/v1/children/${childId}/materials/${materialId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ entryUpdates: [{ id: entry.id, kind: entry.kind }] }),
    })
    expect(noop.status).toBe(200)

    // 实际修改：WORD → SENTENCE（payload 同步换形态，与确认页真实操作一致）
    const edit = await fetch(`${GW}/api/v1/children/${childId}/materials/${materialId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({
        entryUpdates: [{ id: entry.id, kind: 'SENTENCE', payload: { sentence: 'hello', translation: '你好' } }],
      }),
    })
    expect(edit.status).toBe(200)

    const row = await materialDb.material.findUnique({ where: { id: materialId } })
    expect(row.draftEdited).toBe(true)
  })

  it('material online-stats：确认后修改率计入', async () => {
    const confirm = await fetch(`${GW}/api/v1/children/${childId}/materials/${materialId}/confirm`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: '{}',
    })
    expect(confirm.status).toBe(200)

    const stats = await getJson(`${materialUrl}/internal/online-stats?childId=${childId}`)
    expect(stats.status).toBe(200)
    expect(stats.body.confirmedTotal).toBeGreaterThanOrEqual(1)
    expect(stats.body.draftEditedTotal).toBeGreaterThanOrEqual(1)
    expect(stats.body.draftEditedRatio).toBeGreaterThan(0)
    expect(stats.body.recent.confirmedTotal).toBeGreaterThanOrEqual(1)
  })

  it('task dictation-stats / tutor dictation-cards：端点结构完整', async () => {
    const taskUrl = process.env.TASK_URL ?? 'http://localhost:3102'
    const tutorUrl = process.env.TUTOR_URL ?? 'http://localhost:3108'
    const taskStats = await getJson(`${taskUrl}/internal/dictation-stats?childId=${childId}`)
    expect(taskStats.status).toBe(200)
    expect(typeof taskStats.body.total).toBe('number')
    expect(taskStats.body.completionRatio === null || typeof taskStats.body.completionRatio === 'number').toBe(true)

    const cards = await getJson(`${tutorUrl}/internal/dictation-cards?childId=${childId}`)
    expect(cards.status).toBe(200)
    expect(typeof cards.body.cardsShown).toBe('number')
  })
})

describe('S32 解惑分类评测快照', () => {
  it('EvalRun 接受 TUTOR_CLASSIFY 层并可按层读回；未知层仍 400', async () => {
    const version = `classifier-golden-test-${Date.now()}`
    const saved = await fetch(`${materialUrl}/internal/eval-runs`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...INTERNAL },
      body: JSON.stringify({ layer: 'TUTOR_CLASSIFY', goldenSetVersion: version, metrics: { severe_recall: 1, cases: 60 } }),
    })
    expect(saved.status).toBe(201)
    const listed = await getJson(`${materialUrl}/internal/eval-runs?layer=TUTOR_CLASSIFY&limit=5`)
    expect(listed.body.runs.some((run) => run.goldenSetVersion === version)).toBe(true)

    const rejected = await fetch(`${materialUrl}/internal/eval-runs`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...INTERNAL },
      body: JSON.stringify({ layer: 'TUTOR_WHATEVER', metrics: {} }),
    })
    expect(rejected.status).toBe(400)
  })
})
