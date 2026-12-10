/**
 * D 步集成测试（D1）：听写候选与完备词表（AC-S13-听写）。
 *
 * 验三件事：板块名规范化匹配（Unit 4 / unit4 / unit-4 等价）、
 * 跨资料同名候选按确认时间倒序（最近确认优先）、词表全量不截断。
 * 走真实网关上传/确认链路 + material internal 端点。
 */
import { expect, it } from 'vitest'
import {
  makeAccount,
  makeChild,
  uploadMaterials,
  waitForMaterial,
  request,
  materialUrl,
} from './support.mjs'

const internalHeaders = { 'x-internal-token': process.env.INTERNAL_TOKEN ?? 'dev-internal-change-me' }

/** 上传文本资料并确认入库（等待索引不必要：听写不走向量）。 */
async function uploadConfirmed(token, childId, content, filename = '单词表.txt') {
  const created = await uploadMaterials(token, childId, [{ name: filename, content, type: 'text/plain' }])
  expect(created.status).toBe(201)
  const materialId = created.body.materials[0].id
  const detail = await waitForMaterial(token, childId, materialId)
  expect(detail.status).toBe('DRAFT')
  const confirmed = await request(`/children/${childId}/materials/${materialId}/confirm`, {
    token,
    method: 'POST',
    body: {},
  })
  expect(confirmed.status).toBe(200)
  return detail
}

async function candidates(childId, section, kind) {
  const params = new URLSearchParams({ section })
  if (kind) params.set('kind', kind)
  const response = await fetch(`${materialUrl}/internal/children/${childId}/dictation-candidates?${params}`, {
    headers: internalHeaders,
  })
  return { status: response.status, body: await response.json() }
}

async function wordlist(childId, sectionId, kind) {
  const params = new URLSearchParams()
  if (kind) params.set('kind', kind)
  const response = await fetch(`${materialUrl}/internal/children/${childId}/dictation-wordlist/${sectionId}?${params}`, {
    headers: internalHeaders,
  })
  return { status: response.status, body: await response.json() }
}

it('唯一命中 > 规范化板块名匹配 + 词表全量（听写漏词是事故级错误）', async () => {
  const token = await makeAccount('dict1')
  const childId = await makeChild(token)
  const detail = await uploadConfirmed(
    token,
    childId,
    ['# Unit 4 At the weekend', 'responsibility: 责任；职责', 'weekend: 周末', 'picnic: 野餐', 'grandparent: 祖父或祖母；外祖父或外祖母'].join('\n'),
  )
  const section = detail.sections.find((item) => item.label.includes('Unit 4'))

  // 三种写法都命中同一板块：孩子说 unit4 / Unit 4 / unit-4 不该有差别
  for (const query of ['unit4', 'Unit 4', 'unit-4', ' UNIT4 ']) {
    const found = await candidates(childId, query)
    expect(found.status).toBe(200)
    expect(found.body.candidates).toHaveLength(1)
    expect(found.body.candidates[0].sectionId).toBe(section.id)
    expect(found.body.candidates[0].entryCount).toBe(4)
  }

  const list = await wordlist(childId, section.id)
  expect(list.status).toBe(200)
  expect(list.body.words).toHaveLength(4)
  expect(list.body.words.map((word) => word.word)).toEqual(['responsibility', 'weekend', 'picnic', 'grandparent'])
  expect(list.body.words[0].meaning).toBe('责任；职责')
})

it('多候选 > 同名板块跨两份资料按确认时间倒序，最近确认排前', async () => {
  const token = await makeAccount('dict2')
  const childId = await makeChild(token)
  const first = await uploadConfirmed(
    token,
    childId,
    ['# Unit 4', 'apple: 苹果'].join('\n'),
    '七上英语.txt',
  )
  const second = await uploadConfirmed(
    token,
    childId,
    ['# Unit 4', 'banana: 香蕉', 'cherry: 樱桃'].join('\n'),
    '七下英语.txt',
  )

  const found = await candidates(childId, 'unit4')
  expect(found.body.candidates).toHaveLength(2)
  expect(found.body.candidates[0].sectionId).not.toBe(found.body.candidates[1].sectionId)
  // 最近确认的（second）排第一；确认卡片据此标「来自：七下英语」
  expect(found.body.candidates[0].materialId).toBe(second.id)
  expect(found.body.candidates[1].materialId).toBe(first.id)
  expect(found.body.candidates[0].materialTitle).toBe(second.title)
})

it('零命中与不可听写类型 > 没有板块如实空列表；POINT 拒绝 400', async () => {
  const token = await makeAccount('dict3')
  const childId = await makeChild(token)
  await uploadConfirmed(token, childId, ['# Unit 4', 'apple: 苹果'].join('\n'))

  const none = await candidates(childId, 'unit5')
  expect(none.status).toBe(200)
  expect(none.body.candidates).toEqual([])

  const badKind = await candidates(childId, 'unit4', 'POINT')
  expect(badKind.status).toBe(400)
  expect(badKind.body.type).toBe('MATERIAL_DICTATION_KIND_INVALID')
})

it('混排与精确过滤同口径（S14）> 不传 kind 数全部可听写，传了只数该类', async () => {
  const token = await makeAccount('dict5')
  const childId = await makeChild(token)
  // 上传 4 个 WORD，确认页把一条改成 SENTENCE（与真实确认页改类型同路径）
  const created = await uploadMaterials(token, childId, [
    {
      name: '混排词表.txt',
      type: 'text/plain',
      content: ['# Unit 4', 'apple: 苹果', 'banana: 香蕉', 'cherry: 樱桃', 'date: 枣'].join('\n'),
    },
  ])
  const materialId = created.body.materials[0].id
  const draft = await waitForMaterial(token, childId, materialId)
  const entryId = draft.sections[0].entries[0].id
  const edit = await request(`/children/${childId}/materials/${materialId}`, {
    token,
    method: 'PATCH',
    body: {
      entryUpdates: [
        { id: entryId, kind: 'SENTENCE', payload: { sentence: 'I like apples.', translation: '我喜欢苹果。' } },
      ],
    },
  })
  expect(edit.status).toBe(200)
  const confirmed = await request(`/children/${childId}/materials/${materialId}/confirm`, {
    token,
    method: 'POST',
    body: {},
  })
  expect(confirmed.status).toBe(200)
  const sectionId = draft.sections[0].id

  // 不传 kind：混排口径，entryCount 数全部可听写（3 WORD + 1 SENTENCE）
  const mixed = await candidates(childId, 'unit4')
  expect(mixed.status).toBe(200)
  expect(mixed.body.kind).toBe('MIXED')
  expect(mixed.body.candidates[0].entryCount).toBe(4)

  // 传 WORD：只数 WORD（候选卡对孩子说「3 个单词」）
  const words = await candidates(childId, 'unit4', 'WORD')
  expect(words.body.kind).toBe('WORD')
  expect(words.body.candidates[0].entryCount).toBe(3)

  // 词表同口径：不传=4 条逐条带 kind；传 WORD=3 条
  const mixedList = await wordlist(childId, sectionId)
  expect(mixedList.body.kind).toBe('MIXED')
  expect(mixedList.body.words).toHaveLength(4)
  expect(mixedList.body.words.map((item) => item.kind).sort()).toEqual(['SENTENCE', 'WORD', 'WORD', 'WORD'])
  const wordOnly = await wordlist(childId, sectionId, 'WORD')
  expect(wordOnly.body.kind).toBe('WORD')
  expect(wordOnly.body.words).toHaveLength(3)
})

it('词表隔离与缺失 > 别的孩子的板块 404；未确认资料不给词表', async () => {
  const token = await makeAccount('dict4')
  const childId = await makeChild(token)
  const otherToken = await makeAccount('dict4b')
  const otherChildId = await makeChild(otherToken)
  const other = await uploadConfirmed(otherToken, otherChildId, ['# Unit 4', 'apple: 苹果'].join('\n'))
  const otherSectionId = other.sections[0].id

  const stolen = await wordlist(childId, otherSectionId)
  expect(stolen.status).toBe(404)

  // 未确认的 DRAFT 资料板块同样拿不到（词表快照只来自确认入库的资料）
  const created = await uploadMaterials(token, childId, [{ name: '草稿.txt', content: '# Unit 4\nkiwi: 猕猴桃', type: 'text/plain' }])
  const draft = await waitForMaterial(token, childId, created.body.materials[0].id)
  const draftList = await wordlist(childId, draft.sections[0].id)
  expect(draftList.status).toBe(404)
})

async function dictationWords(childId, query, kind) {
  const params = new URLSearchParams({ q: query })
  if (kind) params.set('kind', kind)
  const response = await fetch(`${materialUrl}/internal/children/${childId}/dictation-words?${params}`, {
    headers: internalHeaders,
  })
  return { status: response.status, body: await response.json() }
}

it('S26 词条级检索：点名取词、跨资料同一词只出一条（取最近确认）', async () => {
  const token = await makeAccount('dictwords')
  const childId = await makeChild(token)
  await uploadConfirmed(token, childId, ['# Unit 4', 'apple: 苹果', 'pollute: 污染'].join('\n'), '七下.txt')
  await uploadConfirmed(token, childId, ['# Unit 1', 'apple: 苹果（新）', 'weekend: 周末'].join('\n'), '七上.txt')

  const found = await dictationWords(childId, 'apple pollute')
  expect(found.status).toBe(200)
  const byWord = new Map(found.body.words.map((word) => [word.word, word]))
  expect(byWord.has('apple')).toBe(true)
  expect(byWord.has('pollute')).toBe(true)
  // 同一个词在多个板块/资料里只出一条，释义与出处取最近确认的那份
  expect([...byWord.keys()].filter((word) => word === 'apple')).toHaveLength(1)
  expect(byWord.get('apple').meaning).toBe('苹果（新）')
  expect(byWord.get('apple').sectionLabel).toContain('Unit 1')
  // 只说类型时按 mixed 口径全量取可听写词条
  expect(found.body.kind).toBe('MIXED')
})

it('S26 词条级检索：查询词不在资料里时返回 0 命中，不拿相似词凑数', async () => {
  const token = await makeAccount('dictwords2')
  const childId = await makeChild(token)
  await uploadConfirmed(token, childId, ['# Unit 4', 'apple: 苹果'].join('\n'))
  const found = await dictationWords(childId, 'responsibility')
  expect(found.status).toBe(200)
  expect(found.body.words).toEqual([])
})

it('S26 词条级检索：按整词匹配——app 不命中 apple，week 不命中 weekend；词组里作为完整的词出现才算', async () => {
  const token = await makeAccount('dictwords3')
  const childId = await makeChild(token)
  await uploadConfirmed(token, childId, [
    '# Unit 4',
    'app: 应用程序',
    'apple: 苹果',
    'pineapple: 菠萝',
    'weekend: 周末',
    'go to school: 去上学',
  ].join('\n'))

  const found = await dictationWords(childId, 'app week school')
  expect(found.status).toBe(200)
  expect(found.body.words.map((word) => word.word)).toEqual(['app', 'go to school'])
})
