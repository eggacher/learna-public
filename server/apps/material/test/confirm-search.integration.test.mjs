/**
 * B 步集成测试：确认页保存 → confirm 冻结 → 自动索引 → 双路检索（AC-S13-确认与检索）。
 * 走真实网关链路 + internal 端点；embedding 用门禁 fake（共享 token 越多余弦越近），
 * 语义泛化质量由离线评测负责，这里验链路、冻结语义与精确过滤完备性。
 */
import { expect, it } from 'vitest'
import { makeAccount, makeChild, uploadMaterials, waitForMaterial, request, searchMaterials } from './support.mjs'

const sampleText = [
  '# Unit 1 Where do people live?',
  'city: 城市',
  'country: 国家',
  '一般现在时表示经常发生的动作。',
].join('\n')

/** 上传并等到 DRAFT，返回详情。 */
async function uploadAndWait(token, childId, content = sampleText) {
  const created = await uploadMaterials(token, childId, [{ name: '知识清单.txt', content, type: 'text/plain' }])
  expect(created.status).toBe(201)
  const materialId = created.body.materials[0].id
  const detail = await waitForMaterial(token, childId, materialId)
  return detail
}

it('AC-006 确认页保存 > 标题/板块名可改并反映在详情', async () => {
  const token = await makeAccount('confirm')
  const childId = await makeChild(token)
  const detail = await uploadAndWait(token, childId)
  const entryId = detail.sections[0].entries[0].id
  const sectionId = detail.sections[0].id

  const saved = await request(`/children/${childId}/materials/${detail.id}`, {
    token,
    method: 'PATCH',
    body: {
      title: '英语四上 Unit 1 单词表',
      sectionLabels: { [sectionId]: 'Unit 1 单词' },
      entryUpdates: [{ id: entryId, payload: { word: 'city', meaning: '城市；都市' } }],
    },
  })
  expect(saved.status).toBe(200)

  const after = await request(`/children/${childId}/materials/${detail.id}`, { token })
  expect(after.body.title).toBe('英语四上 Unit 1 单词表')
  expect(after.body.sections[0].label).toBe('Unit 1 单词')
  expect(after.body.sections[0].entries[0].payload).toEqual({ word: 'city', meaning: '城市；都市' })
})

it('AC-007 确认 > 冻结入库；重复确认与确认后修改都被拒绝', async () => {
  const token = await makeAccount('freeze')
  const childId = await makeChild(token)
  const detail = await uploadAndWait(token, childId)

  const confirmed = await request(`/children/${childId}/materials/${detail.id}/confirm`, { token, method: 'POST' })
  expect(confirmed.status).toBe(200)
  expect(confirmed.body.confirmed).toBe(true)

  // DRAFT 态 PATCH 可以、CONFIRMED 后冻结
  const patchAfter = await request(`/children/${childId}/materials/${detail.id}`, {
    token,
    method: 'PATCH',
    body: { title: '不该改成功' },
  })
  expect(patchAfter.status).toBe(409)

  const again = await request(`/children/${childId}/materials/${detail.id}/confirm`, { token, method: 'POST' })
  expect(again.status).toBe(409)

  const row = await request(`/children/${childId}/materials/${detail.id}`, { token })
  expect(row.body.status).toBe('CONFIRMED')
  expect(row.body.title).toBe(detail.title)
})

it('AC-008 确认后自动索引 > 语义检索命中已确认资料，未确认的不出现', async () => {
  const token = await makeAccount('search')
  const childId = await makeChild(token)
  const confirmed = await uploadAndWait(token, childId)
  const draft = await uploadMaterials(token, childId, [{ name: '草稿.txt', content: 'city: 城市名', type: 'text/plain' }])
  await waitForMaterial(token, childId, draft.body.materials[0].id)
  await request(`/children/${childId}/materials/${confirmed.id}/confirm`, { token, method: 'POST' })

  // 索引是 confirm 后异步的；worker 轮询 + confirm 内 kick，fake embedding 秒级
  let hits = []
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const result = await searchMaterials(childId, { q: '城市' })
    expect(result.status).toBe(200)
    if (result.body.indexStatus === 'READY' && result.body.hits.length > 0) {
      hits = result.body.hits
      break
    }
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  expect(hits.length).toBeGreaterThan(0)
  expect(hits.every((hit) => hit.materialId === confirmed.id)).toBe(true)
  expect(hits[0].kind).toBe('WORD')

  // DRAFT 资料绝不进检索
  const draftIds = new Set(hits.map((hit) => hit.materialId))
  expect(draftIds.has(draft.body.materials[0].id)).toBe(false)
})

it('AC-009 听写精确路 > section+kind 两级过滤返回完整词表，不含其它类型', async () => {
  const token = await makeAccount('exact')
  const childId = await makeChild(token)
  const detail = await uploadAndWait(token, childId)
  await request(`/children/${childId}/materials/${detail.id}/confirm`, { token, method: 'POST' })

  const section = detail.sections[0]
  let body = null
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const result = await searchMaterials(childId, { q: '', section: section.label, kind: 'WORD', mode: 'exact' })
    expect(result.status).toBe(200)
    if (result.body.hits.length >= 2) {
      body = result.body
      break
    }
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  expect(body).not.toBeNull()
  expect(body.routes).toContain('exact')
  // 完备性：两条 WORD 都在，POINT 不混入；mode=exact 无向量分
  expect(body.hits.map((hit) => hit.kind)).toEqual(['WORD', 'WORD'])
  expect(body.hits.every((hit) => hit.score === null)).toBe(true)
})

it('AC-010 隔离 > 别的孩子的资料不进检索结果', async () => {
  const tokenA = await makeAccount('iso-a')
  const childA = await makeChild(tokenA)
  const tokenB = await makeAccount('iso-b')
  const childB = await makeChild(tokenB)

  const detailA = await uploadAndWait(tokenA, childA)
  await request(`/children/${childA}/materials/${detailA.id}/confirm`, { token: tokenA, method: 'POST' })

  let result = null
  for (let attempt = 0; attempt < 20; attempt += 1) {
    result = await searchMaterials(childB, { q: '城市' })
    if (result.body.indexStatus === 'READY') break
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  // 孩子 B 没确认过任何资料：UNAVAILABLE 或空结果，绝不能看到孩子 A 的词
  expect(result.status).toBe(200)
  expect(result.body.hits.every((hit) => hit.materialId !== detailA.id)).toBe(true)
})
