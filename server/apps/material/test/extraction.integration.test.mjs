/**
 * A 步集成测试：上传 → 解析（fake OCR + fake 抽取）→ 草稿落库 → 列表/详情/删除。
 * 走真实网关链路（AC-S13-录入），解析质量由离线评测负责，这里验链路与状态机。
 * AC-001 上传多文件逐份建资料；AC-002 解析终态 DRAFT 与板块/条目落库；
 * AC-003 标题自动生成；AC-004 删除即取消；AC-005 孩子数据隔离。
 */
import { expect, it } from 'vitest'
import { makeAccount, makeChild, uploadMaterials, waitForMaterial, request, materialDb } from './support.mjs'

const sampleText = [
  '# Unit 1 Where do people live?',
  'city: 城市',
  'country: 国家',
  '一般现在时表示经常发生的动作。',
].join('\n')

it('AC-001 上传 > 多文件逐份建资料并返回 QUEUED', async () => {
  const token = await makeAccount('upload')
  const childId = await makeChild(token)
  const created = await uploadMaterials(token, childId, [
    { name: 'unit1.txt', content: sampleText, type: 'text/plain' },
    { name: 'unit2.txt', content: 'Unit 2 At home\ndog: 狗', type: 'text/plain' },
  ])
  expect(created.status).toBe(201)
  expect(created.body.materials).toHaveLength(2)
  expect(created.body.materials.every((m) => m.status === 'QUEUED')).toBe(true)
})

it('AC-006 去重 > 同一文件重传返回 duplicate 指向已有资料，不建新行', async () => {
  const token = await makeAccount('dedup')
  const childId = await makeChild(token)
  const first = await uploadMaterials(token, childId, [
    { name: '四上知识清单.txt', content: sampleText, type: 'text/plain' },
  ])
  const firstId = first.body.materials[0].id

  // 同字节不同文件名也命中：去重靠内容哈希不看名字
  const second = await uploadMaterials(token, childId, [
    { name: '四上知识清单副本.txt', content: sampleText, type: 'text/plain' },
  ])
  expect(second.status).toBe(201)
  expect(second.body.materials).toHaveLength(1)
  expect(second.body.materials[0].duplicate).toBe(true)
  expect(second.body.materials[0].id).toBe(firstId)

  // 列表里firstId 只有 1 条（重复上传没建新行）；标题已被 fake 抽取改写，不按标题断言
  const list = await request(`/children/${childId}/materials`, { token })
  expect(list.body.materials.filter((m) => m.id === firstId).length).toBe(1)
})

it('AC-007 去重 > FAILED 后重传删旧重建，新行可正常解析', async () => {
  const token = await makeAccount('dedup-retry')
  const childId = await makeChild(token)
  const first = await uploadMaterials(token, childId, [
    { name: '重试清单.txt', content: sampleText, type: 'text/plain' },
  ])
  const firstId = first.body.materials[0].id

  // 等 fake worker 把首次抽取跑进终态再置 FAILED：worker 完成时会无条件 SET status，
  // 若与 UPDATE FAILED 竞态会把行覆盖回非 FAILED，用例就随机挂（与被测行为无关的时序噪声）
  await waitForMaterial(token, childId, firstId)

  // 直接把旧行置成 FAILED 模拟抽取失败，重传应删旧重建拿到新 id
  await materialDb.$executeRawUnsafe(
    `UPDATE "material"."Material" SET status = 'FAILED', "failureCode" = 'MATERIAL_INTERNAL_ERROR' WHERE id = $1`,
    firstId,
  )
  const second = await uploadMaterials(token, childId, [
    { name: '重试清单.txt', content: sampleText, type: 'text/plain' },
  ])
  expect(second.body.materials[0].duplicate).toBeUndefined()
  expect(second.body.materials[0].id).not.toBe(firstId)
})

it('AC-002 解析 > TEXT 资料落草稿：板块/条目/向量块状态与修改率字段', async () => {
  const token = await makeAccount('draft')
  const childId = await makeChild(token)
  const created = await uploadMaterials(token, childId, [
    { name: '四上英语知识清单.txt', content: sampleText, type: 'text/plain' },
  ])
  const materialId = created.body.materials[0].id

  const detail = await waitForMaterial(token, childId, materialId)
  // fake 抽取确定性规则：「# Unit 1 …」是新板块，两行「词：释义」归 WORD
  expect(detail.status).toBe('DRAFT')
  expect(detail.sections).toHaveLength(1)
  expect(detail.sections[0].label).toContain('Unit 1')
  expect(detail.sections[0].entries.map((entry) => entry.kind)).toEqual(['WORD', 'WORD', 'POINT'])
  expect(detail.sections[0].entries[0].payload).toEqual({ word: 'city', meaning: '城市' })

  const row = await materialDb.material.findUniqueOrThrow({ where: { id: materialId } })
  // fake 抽取 title 规则：首个非板块头行（标题覆盖链路在 B 步确认页再验）
  expect(row.title).toBe('city: 城市')
  expect(row.attemptCount).toBe(1)
})

it('AC-003 列表 > 状态流转可见且按孩子隔离', async () => {
  const token = await makeAccount('list')
  const otherToken = await makeAccount('other')
  const childId = await makeChild(token)
  const otherChildId = await makeChild(otherToken)
  const created = await uploadMaterials(token, childId, [
    { name: '知识清单.txt', content: sampleText, type: 'text/plain' },
  ])
  const materialId = created.body.materials[0].id
  await waitForMaterial(token, childId, materialId)

  const mine = await request(`/children/${childId}/materials`, { token })
  expect(mine.status).toBe(200)
  expect(mine.body.materials.map((m) => m.status)).toContain('DRAFT')
  expect(mine.body.materials.some((m) => m.id === materialId)).toBe(true)

  // 另一个家长的列表与详情都看不到（孩子数据隔离）
  const theirs = await request(`/children/${otherChildId}/materials`, { token: otherToken })
  expect(theirs.body.materials).toHaveLength(0)
  const crossRead = await request(`/children/${otherChildId}/materials/${materialId}`, { token: otherToken })
  expect(crossRead.status).toBe(404)
})

it('AC-004 删除 > 解析中删除即取消，库与文件都清掉', async () => {
  const token = await makeAccount('delete')
  const childId = await makeChild(token)
  const created = await uploadMaterials(token, childId, [
    { name: 'cancel-me.txt', content: sampleText, type: 'text/plain' },
  ])
  const materialId = created.body.materials[0].id

  const removed = await request(`/children/${childId}/materials/${materialId}`, { token, method: 'DELETE' })
  expect(removed.status).toBe(200)

  const gone = await request(`/children/${childId}/materials/${materialId}`, { token })
  expect(gone.status).toBe(404)
  // worker 即使稍后抢到旧 QUEUED 行也找不到资料：库中无残留
  const row = await materialDb.material.findUnique({ where: { id: materialId } })
  expect(row).toBeNull()
  const files = await materialDb.materialFile.count({ where: { materialId } })
  expect(files).toBe(0)
})

it('AC-005 校验 > 空文件与超量拒绝，坏类型 415', async () => {
  const token = await makeAccount('validate')
  const childId = await makeChild(token)
  const empty = await uploadMaterials(token, childId, [])
  expect(empty.status).toBe(400)

  const eleven = Array.from({ length: 11 }, (_, index) => ({
    name: `unit${index}.txt`,
    content: `第${index}单元\n练习要点一`,
    type: 'text/plain',
  }))
  const tooMany = await uploadMaterials(token, childId, eleven)
  expect(tooMany.status).toBe(400)

  const bad = await uploadMaterials(token, childId, [
    { name: 'virus.exe', content: 'MZ...', type: 'application/octet-stream' },
  ])
  expect(bad.status).toBe(415)
})
