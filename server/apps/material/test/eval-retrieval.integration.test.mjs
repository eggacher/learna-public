/**
 * S13 E1 检索层确定性评测（进门禁）：golden QA 集跑 Recall@5 / MRR，
 * 词表完备率必须 100%（听写漏词是事故级错误），快照落 EvalRun。
 *
 * golden 语料与查询按 fake embedding「共享 token 越多、余弦越近」的性质设计，
 * 门禁内确定性可断言；真实模型下的泛化表现由离线 LLM 评审负责（不进门禁）。
 */
import { afterAll, describe, expect, it } from 'vitest'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { fixtures, makeAccount, makeChild, uploadMaterials, waitForMaterial, searchMaterials, materialDb, materialUrl } from './support.mjs'

const INTERNAL = { 'x-internal-token': process.env.INTERNAL_TOKEN ?? 'dev-internal-change-me' }
const GOLDEN_VERSION = 'golden-2026-11-11-v1'
const K = 5

/** 检索命中是否覆盖期望板块（任一 expect 出现在前 K 条）。 */
function recallAtK(hits, expectedLabels) {
  const labels = hits.slice(0, K).map((hit) => hit.sectionLabel)
  return expectedLabels.some((label) => labels.some((hit) => hit.includes(label)))
}

/** MRR：期望板块第一次出现排名的倒数；没命中记 0。 */
function reciprocalRank(hits, expectedLabels) {
  for (let index = 0; index < hits.length; index += 1) {
    const hit = hits[index]
    if (expectedLabels.some((label) => hit.sectionLabel.includes(label))) return 1 / (index + 1)
  }
  return 0
}

afterAll(async () => {
  await materialDb.$disconnect()
})

describe('S13 E1 检索层评测（golden 集 + 词表完备率）', () => {
  let childId = ''
  let corpus = ''

  it('准备：上传语料并确认入库', async () => {
    const token = await makeAccount('s13eval')
    childId = await makeChild(token)
    corpus = await readFile(join(fixtures, 'golden', 'corpus.txt'), 'utf8')
    const uploaded = await uploadMaterials(token, childId, [
      { name: '五年级上英语单词表.txt', content: corpus, type: 'text/plain' },
    ])
    expect(uploaded.status).toBe(201)
    const materialId = uploaded.body.materials[0].id
    const detail = await waitForMaterial(token, childId, materialId)
    expect(detail.status).toBe('DRAFT')
    const confirmed = await fetch(`${materialUrl.startsWith('http') ? materialUrl : materialUrl}/internal/children/${childId}/material-search?q=probe`, {
      headers: INTERNAL,
    })
    expect(confirmed.status).toBe(200)
    const confirm = await fetch(`${process.env.GATEWAY_URL ?? 'http://localhost:3000'}/api/v1/children/${childId}/materials/${materialId}/confirm`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: '{}',
    })
    expect(confirm.status).toBe(200)
    // 等索引 worker 把本资料的 chunk 全部建成 READY（probe 检索会撞上 LIKE 降级假阳性）
    const deadline = Date.now() + 20_000
    let ready = false
    while (Date.now() < deadline) {
      const total = await materialDb.materialChunk.count({ where: { materialId } })
      const readyCount = await materialDb.materialChunk.count({ where: { materialId, status: 'READY' } })
      if (total > 0 && total === readyCount) {
        ready = true
        break
      }
      await new Promise((resolve) => setTimeout(resolve, 500))
    }
    expect(ready).toBe(true)
  })

  it('golden 集逐条评测：Recall@5 = 1.0、MRR ≥ 0.9，快照落 EvalRun', async () => {
    const golden = JSON.parse(await readFile(join(fixtures, 'golden', 'retrieval.json'), 'utf8'))
    expect(golden.cases.length).toBeGreaterThanOrEqual(50)

    let hitCount = 0
    let rrSum = 0
    const failures = []
    const nonFirst = []
    for (const testCase of golden.cases) {
      const result = await searchMaterials(childId, { q: testCase.q })
      expect(result.status).toBe(200)
      const hits = result.body.hits
      if (recallAtK(hits, testCase.expect)) {
        hitCount += 1
      } else {
        failures.push(`${testCase.q} → [${hits.slice(0, 3).map((hit) => hit.sectionLabel).join(' | ')}]（期望 ${testCase.expect.join('/')}）`)
      }
      const rr = reciprocalRank(hits, testCase.expect)
      if (rr < 1) nonFirst.push(`${rr.toFixed(2)} ${testCase.q}`)
      rrSum += rr
    }
    const recallAt5 = hitCount / golden.cases.length
    const mrr = rrSum / golden.cases.length
    // 评测失败先输出全部未命中项，方便对照语料修 golden 或检索
    if (failures.length > 0) {
      console.log(`未命中 ${failures.length} 条：\n${failures.join('\n')}`)
    }
    console.log(`非首位 ${nonFirst.length} 条：\n${nonFirst.join('\n')}`)
    expect(recallAt5).toBe(1)
    expect(mrr).toBeGreaterThanOrEqual(0.9)

    // 快照落库：报表页与离线趋势读同一份
    const saved = await fetch(`${materialUrl}/internal/eval-runs`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...INTERNAL },
      body: JSON.stringify({
        layer: 'RETRIEVAL',
        goldenSetVersion: GOLDEN_VERSION,
        metrics: { recall_at_5: recallAt5, mrr, cases: golden.cases.length },
      }),
    })
    expect(saved.status).toBe(201)

    const listed = await fetch(`${materialUrl}/internal/eval-runs?layer=RETRIEVAL&limit=10`, { headers: INTERNAL })
    expect(listed.status).toBe(200)
    const runs = (await listed.json()).runs
    expect(runs.length).toBeGreaterThanOrEqual(1)
    expect(runs[0].metrics.recall_at_5).toBe(1)
  })

  it('词表完备率 = 100%：每个板块的听写词表与冻结条目数一致，零漏词', async () => {
    const sections = await materialDb.materialSection.findMany({
      where: { material: { childId }, label: { startsWith: 'Unit' } },
      orderBy: { label: 'asc' },
    })
    expect(sections.length).toBeGreaterThanOrEqual(5)

    for (const section of sections) {
      const dbWordCount = await materialDb.materialEntry.count({
        where: { sectionId: section.id, kind: 'WORD' },
      })
      expect(dbWordCount).toBeGreaterThan(0)
      const response = await fetch(
        `${materialUrl}/internal/children/${childId}/dictation-wordlist/${section.id}?kind=WORD`,
        { headers: INTERNAL },
      )
      expect(response.status).toBe(200)
      const wordlist = await response.json()
      // 完备率定义：词表端点返回数 / 库内冻结条目数 = 1.0（一条都不能少）
      expect(wordlist.words.length).toBe(dbWordCount)
    }
  })
})
