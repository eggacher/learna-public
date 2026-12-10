/** 离线试验：先从合成题独立提出可见关系，再尝试绑定模型自述；结果不是正确性证明。 */
import { readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, relative, resolve } from 'node:path'
import { loadEnv } from '@server/http'
import { callChatCompletion } from '../dist/tutor/pipeline/providers/llm-chat.js'

const [manifestPath, outputPath] = process.argv.slice(2)
if (!manifestPath || !outputPath) {
  throw new Error('用法：node scripts/freepage-independent-requirements-experiment.mjs 合成题清单 输出JSON')
}
loadEnv()
const root = dirname(realpathSync(resolve(manifestPath)))
const cases = JSON.parse(readFileSync(realpathSync(resolve(manifestPath)), 'utf8')).cases
if (!Array.isArray(cases) || cases.length < 1 || cases.length > 4) {
  throw new Error('离线清单应包含 1–4 道合成题')
}
const model = 'deepseek-v4-1-flash-261017'
const results = []
let calls = 0
async function ask(system, user) {
  calls += 1
  const text = await callChatCompletion({ model, purpose: 's23-offline-independent-requirements', temperature: 0.1, timeoutMs: 60_000, maxTokens: 4000, jsonMode: true, system, user: JSON.stringify(user) })
  return JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, ''))
}
for (const entry of cases) {
  if (typeof entry.id !== 'string' || typeof entry.problem !== 'string' || typeof entry.evidenceFile !== 'string') {
    throw new Error('合成题清单缺少编号、题目或证据路径')
  }
  const evidencePath = realpathSync(resolve(root, entry.evidenceFile))
  const inside = relative(root, evidencePath)
  if (!inside || inside.startsWith('..') || isAbsolute(inside)) {
    throw new Error('证据文件必须位于合成题清单目录内')
  }
  const evidence = JSON.parse(readFileSync(evidencePath, 'utf8')).visualEvidence
  const started = Date.now()
  try {
    // 第一轮不提供页面和模型声明，避免把生成者自己说的话当成题目要求。
    const requirements = await ask(
      '你是数学动画的独立验收设计员。仅根据合成题写出画面中必须可见的对象和关系，不要假设某页面已经实现。只输出 JSON：{"requirements":[{"id":"R1","kind":"count|identity|motion|spatial|quantity|other","description":"题意要求的可见事实"}]}。不能仅列最终答案；列出关键过程、对象身份与空间关系，确实不可见的事实不要伪装为可视证据。',
      { problem: entry.problem },
    )
    // 第二轮只尝试关联文字声明，永远不将绑定成功解释为 SVG 实际实现。
    const bindings = await ask(
      '你负责将独立验收要求和页面作者的对象声明做文字关联，不看图、不执行代码。只输出 JSON：{"bindings":[{"requirementId":"R1","status":"bound|partial|unbound","objectIds":["声明中已有的ID"],"stages":[0],"reason":"一句话"}]}。无足够证据必须 partial 或 unbound；不能凭名称推断两个不同对象是同一对象。绑定只说明可能相关，不证明实际页面实现或数学正确。',
      { requirements, visualEvidence: evidence },
    )
    results.push({ id: entry.id, elapsedMs: Date.now() - started, requirements, bindings })
    console.log(`${entry.id}: 完成 · ${Date.now() - started}ms`)
  } catch (error) {
    const reason = error && typeof error === 'object' && 'reason' in error ? String(error.reason) : 'EXPERIMENT_ERROR'
    results.push({ id: entry.id, elapsedMs: Date.now() - started, error: reason })
    console.log(`${entry.id}: 失败 ${reason}`)
  }
}
writeFileSync(resolve(outputPath), JSON.stringify({ model, calls, results }, null, 2), { flag: 'wx' })
