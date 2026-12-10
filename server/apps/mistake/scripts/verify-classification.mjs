#!/usr/bin/env node
/**
 * B 小步的真实分类样例核验（会调用真实模型，不放进 pnpm test）。
 *
 * 用法：
 *   set -a && . ./.env && set +a && pnpm --filter @server/mistake build
 *   node server/apps/mistake/scripts/verify-classification.mjs
 *
 * 输出每条样例的期望/实际，以及三个必须分开看的指标：
 * 命中率、误挂率（本该拒却被挂上）、越界数（返回树外节点，恒应为 0）。
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')

// 独立运行时自己加载仓库根 .env（pnpm test 不走这个脚本，不进 CI 常规路径）
const { loadEnv } = await import('@server/http')
loadEnv()

const { createLlmClassifier } = await import(join(root, 'dist/mistakes/providers/llm-classifier.js'))
const { KNOWLEDGE_POINT_SKELETON, knowledgePointPath } = await import(
  join(root, 'dist/mistakes/knowledge-point-skeleton.js')
)
const treePaths = new Set(KNOWLEDGE_POINT_SKELETON.map((node) => knowledgePointPath(node)))

const { samples } = JSON.parse(readFileSync(join(root, 'test/samples/classification.samples.json'), 'utf8'))
const classifier = createLlmClassifier()

const rows = []
for (const sample of samples) {
  let actual = null
  let error = null
  try {
    const result = await classifier.classify({ question: sample.question, subject: sample.subject })
    actual = result ? knowledgePointPath(result) : null
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause)
  }
  const ok = error ? false : actual === sample.expectedPath
  rows.push({ ...sample, actual, error, ok })
  console.log(`${ok ? '✅' : '❌'} ${sample.id} ${sample.question.slice(0, 40)}`)
  if (!ok) console.log(`    期望 ${sample.expectedPath ?? 'null'} / 实际 ${actual ?? error ?? 'null'}`)
}

const gradeable = rows.filter((row) => row.expectedPath !== null)
const rejects = rows.filter((row) => row.expectedPath === null)
const hit = gradeable.filter((row) => row.ok).length
const falseAttach = rejects.filter((row) => row.actual !== null).length
const outOfTree = rows.filter((row) => row.actual !== null && !treePaths.has(row.actual)).length

console.log('\n— 汇总 —')
console.log(`可归类样例命中：${hit}/${gradeable.length}`)
console.log(`应拒样例被误挂：${falseAttach}/${rejects.length}（必须为 0）`)
console.log(`返回树外节点：${outOfTree}（必须为 0）`)
if (rows.some((row) => row.error)) {
  console.log(`调用失败：${rows.filter((row) => row.error).length} 条，首条 ${rows.find((row) => row.error).error}`)
}

// 命中率不达标或出现误挂/越界时用非零退出码，便于将来接进 CI。
process.exitCode = falseAttach === 0 && outOfTree === 0 && hit / gradeable.length >= 0.85 ? 0 : 1
