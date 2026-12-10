#!/usr/bin/env node
/**
 * S13 E2 生成层离线评审（LLM-as-judge，不进门禁）：
 * 对 golden 集逐条「检索 → 生成 → 评审」，落 EvalRun（layer=GENERATION）。
 *
 * 与 E1 确定性评测的分工：E1 在门禁里验证检索链路（Recall/MRR/完备率），
 * 本脚本验证生成质量（忠实度=回答是否被检索证据支持、相关性=证据能否回答问题），
 * 需要真模型判断语义，只能离线手动跑：
 *   pnpm --filter @server/material eval:generation
 *
 * 环境变量：JUDGE_BASE_URL / JUDGE_API_KEY / JUDGE_MODEL（缺省回退 EXTRACTION_*，
 * 供应商同 OpenAI 兼容协议；MATERIAL_URL/INTERNAL_TOKEN 同集成测试）。
 */
import { readFile } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const MATERIAL_URL = process.env.MATERIAL_URL ?? 'http://localhost:3010'
const INTERNAL_TOKEN = process.env.INTERNAL_TOKEN ?? 'dev-internal-change-me'
const BASE_URL = (process.env.JUDGE_BASE_URL ?? process.env.EXTRACTION_BASE_URL ?? '').replace(/\/$/, '')
const API_KEY = process.env.JUDGE_API_KEY ?? process.env.EXTRACTION_API_KEY
const MODEL = process.env.JUDGE_MODEL ?? process.env.EXTRACTION_MODEL ?? ''
const TOP_CONTEXTS = 4

if (!BASE_URL || !API_KEY || !MODEL) {
  console.error('缺少 JUDGE_*/EXTRACTION_* 配置（BASE_URL/API_KEY/MODEL），无法跑评审')
  process.exit(1)
}

/** OpenAI 兼容 chat 调用，json_object 模式输出。 */
async function chatJson(systemPrompt, userPrompt) {
  const response = await fetch(`${BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: { authorization: `Bearer ${API_KEY}`, 'content-type': 'application/json' },
    signal: AbortSignal.timeout(120_000),
    body: JSON.stringify({
      model: MODEL,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
    }),
  })
  if (!response.ok) throw new Error(`LLM_UNAVAILABLE_${response.status}`)
  const body = await response.json()
  const content = body.choices?.[0]?.message?.content
  if (typeof content !== 'string') throw new Error('LLM_BAD_RESPONSE')
  return JSON.parse(content)
}

async function search(query, childId) {
  const response = await fetch(`${MATERIAL_URL}/internal/children/${childId}/material-search?q=${encodeURIComponent(query)}`, {
    headers: { 'x-internal-token': INTERNAL_TOKEN },
  })
  if (response.status !== 200) throw new Error(`SEARCH_FAILED_${response.status}`)
  return response.json()
}

async function main() {
  const golden = JSON.parse(await readFile(join(HERE, '..', 'test', 'fixtures', 'golden', 'retrieval.json'), 'utf8'))
  const childId = process.argv[2]
  if (!childId) {
    console.error('用法：node scripts/eval-generation.mjs <childId>（该孩子需已确认入库 golden 语料）')
    process.exit(1)
  }

  const tutorPrompt = [
    '你是小学生的答疑助手。根据「资料片段」回答孩子的问题。',
    '规则：只用资料片段里的内容回答；片段不足以回答就明确说「资料里没有找到」，不许编造。',
    '回答简短，面向小学高年级孩子。',
  ].join('\n')

  const judgePrompt = [
    '你是 RAG 生成质量评审。输入：问题、资料片段、助手回答。',
    '输出 JSON：{"faithfulness": 0~1, "relevance": 0~1, "reason": "一句话"}。',
    'faithfulness：回答中的每个论断是否都能在资料片段里找到依据（编造=0，完全有据=1）。',
    'relevance：资料片段是否能回答该问题（无关=0，完全能=1）；「资料里没有找到」式回答按片段是否真的不含答案打分。',
  ].join('\n')

  let faithSum = 0
  let relSum = 0
  const rows = []
  for (const testCase of golden.cases) {
    const result = await search(testCase.q, childId)
    const contexts = (result.hits ?? []).slice(0, TOP_CONTEXTS).map((hit) => `【${hit.sectionLabel}】${hit.excerpt}`)
    const contextText = contexts.length > 0 ? contexts.join('\n') : '（无检索结果）'

    const answer = await chatJson(tutorPrompt, `孩子的问题：${testCase.q}\n\n资料片段：\n${contextText}`)
    const verdict = await chatJson(judgePrompt, `问题：${testCase.q}\n\n资料片段：\n${contextText}\n\n助手回答：${answer.answer ?? JSON.stringify(answer)}`)

    const faithfulness = Number(verdict.faithfulness)
    const relevance = Number(verdict.relevance)
    faithSum += faithfulness
    relSum += relevance
    rows.push({ q: testCase.q, faithfulness, relevance, reason: verdict.reason })
    console.log(`[${rows.length}/${golden.cases.length}] ${testCase.q} 忠实=${faithfulness} 相关=${relevance} ${verdict.reason ?? ''}`)
  }

  const metrics = {
    faithfulness: Number((faithSum / rows.length).toFixed(4)),
    relevance: Number((relSum / rows.length).toFixed(4)),
    cases: rows.length,
    top_contexts: TOP_CONTEXTS,
    model: MODEL,
  }
  console.log('\n汇总：', JSON.stringify(metrics, null, 2))

  const saved = await fetch(`${MATERIAL_URL}/internal/eval-runs`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-internal-token': INTERNAL_TOKEN },
    body: JSON.stringify({ layer: 'GENERATION', goldenSetVersion: golden.version, metrics }),
  })
  console.log('EvalRun 落库：', saved.status, saved.status === 201 ? (await saved.json()).id : await saved.text())
}

main().catch((error) => {
  console.error('评审失败：', error)
  process.exit(1)
})
