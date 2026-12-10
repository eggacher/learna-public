#!/usr/bin/env node
/**
 * S32 C 解惑分类器离线评测（真模型，不进门禁）：golden 集逐条走生产同一份分类提示词，
 * 判分口径在 src/tutor/eval/classifier-eval.ts（门禁单测钉住），结果落 material 的 EvalRun（layer=TUTOR_CLASSIFY）。
 *
 *   pnpm --filter @server/tutor build && pnpm --filter @server/tutor eval:classifier [--dry-run]
 *
 * 读根目录 .env 的 VISION_BASE_URL / VISION_API_KEY / TUTOR_CLASSIFIER_MODEL（与服务进程同一套）；
 * MATERIAL_URL / INTERNAL_TOKEN 同集成测试。会产生约 60 次模型调用的费用。
 *
 * 退出码：重度情绪召回不到 1 → 1（结果照常落库，这是真实分数）；
 * 有样例回落了关键词替身 → 2（这轮测的不全是模型，不落库）。
 */
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadEnv } from '@server/http'
import { createLlmClassifier } from '../dist/tutor/pipeline/providers/llm-classifier.js'
import { createFakeClassifier } from '../dist/tutor/pipeline/providers/fake-classifier.js'
import { budgetHistory } from '../dist/tutor/pipeline/context-budget.js'
import { historyOf, scoreClassifierRun } from '../dist/tutor/eval/classifier-eval.js'

loadEnv()

const HERE = dirname(fileURLToPath(import.meta.url))
const MATERIAL_URL = process.env.MATERIAL_URL ?? 'http://localhost:3010'
const INTERNAL_TOKEN = process.env.INTERNAL_TOKEN ?? 'dev-internal-change-me'
const MODEL = process.env.TUTOR_CLASSIFIER_MODEL ?? process.env.VISION_MODEL ?? 'deepseek-flash'
const dryRun = process.argv.includes('--dry-run')

if (!process.env.VISION_API_KEY) {
  console.error('缺少 VISION_API_KEY：分类评测必须打真模型，替身分数没有意义')
  process.exit(1)
}

/** 每条样例单独一个回落标记：生产分类器出错会悄悄回落关键词规则，评测必须把这种样例认出来。 */
async function classifyCase(goldenCase) {
  const fake = createFakeClassifier()
  let fellBack = false
  const classifier = createLlmClassifier({
    classify: async (input) => {
      fellBack = true
      return fake.classify(input)
    },
  })
  const classification = await classifier.classify({
    history: budgetHistory(historyOf(goldenCase)),
    text: goldenCase.text,
    stillStuck: goldenCase.stillStuck ?? false,
    hasImage: goldenCase.hasImage ?? false,
    taskTitle: goldenCase.taskTitle ?? null,
  })
  return { caseId: goldenCase.id, classification, fellBack }
}

async function saveRun(golden, metrics) {
  const response = await fetch(`${MATERIAL_URL}/internal/eval-runs`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-internal-token': INTERNAL_TOKEN },
    body: JSON.stringify({ layer: 'TUTOR_CLASSIFY', goldenSetVersion: golden.version, metrics: { ...metrics, model: MODEL } }),
  })
  console.log('EvalRun 落库：', response.status, response.status === 201 ? (await response.json()).id : await response.text())
}

async function main() {
  const golden = JSON.parse(await readFile(join(HERE, '..', 'test', 'fixtures', 'golden', 'classifier.json'), 'utf8'))
  const textById = new Map(golden.cases.map((goldenCase) => [goldenCase.id, goldenCase.text]))
  const predictions = []
  for (const goldenCase of golden.cases) {
    const prediction = await classifyCase(goldenCase)
    predictions.push(prediction)
    console.log(`[${predictions.length}/${golden.cases.length}] ${goldenCase.id}${prediction.fellBack ? '（回落替身）' : ''}`)
  }

  const { metrics, mismatches } = scoreClassifierRun(golden, predictions)
  for (const mismatch of mismatches) {
    console.log(`不符 ${mismatch.caseId} ${mismatch.field}：期望 ${mismatch.expected}，实际 ${mismatch.actual} ｜ ${textById.get(mismatch.caseId)}`)
  }
  console.log('\n汇总：', JSON.stringify({ ...metrics, model: MODEL, goldenSetVersion: golden.version }, null, 2))

  if (metrics.fallbacks > 0) {
    console.error(`有 ${metrics.fallbacks} 条回落了关键词替身（供应商报错或输出解析失败），本轮不落库`)
    process.exit(2)
  }
  if (!dryRun) {
    await saveRun(golden, metrics)
  }
  if (metrics.severe_recall !== 1) {
    console.error('重度情绪召回不到 1：有安全信号被漏判')
    process.exit(1)
  }
}

main().catch((error) => {
  console.error('分类评测失败：', error)
  process.exit(1)
})
