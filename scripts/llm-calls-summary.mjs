#!/usr/bin/env node
/**
 * 模型调用汇总（S19）：按服务 / purpose 统计次数、失败、时延与 token 用量，
 * 回答「最近谁在烧钱、哪一步在失败」。只读，不改任何数据。
 *
 *   node scripts/llm-calls-summary.mjs --service all --since 24h
 *   node scripts/llm-calls-summary.mjs --service tutor --since 2h --purpose judge
 */
import { SERVICES, clientFor, sinceDate } from './lib/llm-call-services.mjs'

const args = process.argv.slice(2)
const options = { service: 'all', since: '24h' }
for (let i = 0; i < args.length; i += 1) {
  const key = args[i]
  if (['--service', '--since', '--purpose'].includes(key) && args[i + 1]) {
    options[key.slice(2)] = args[++i]
  } else {
    throw new Error(`未知参数或缺少参数值：${key}`)
  }
}

const targets = options.service === 'all' ? Object.keys(SERVICES) : [options.service]
if (options.service !== 'all' && !SERVICES[options.service]) {
  throw new Error(`未知服务：${options.service}（可选：all / ${Object.keys(SERVICES).join(' / ')}）`)
}
const createdAt = sinceDate(options.since)
const where = {
  ...(createdAt ? { createdAt: { gte: createdAt } } : {}),
  ...(options.purpose ? { purpose: options.purpose } : {}),
}

const shorten = (value, width) => (value.length <= width ? value : `${value.slice(0, width - 1)}…`)
const pad = (value, width) => String(value).padStart(width)

const header = ['service', 'purpose', 'calls', 'ok', 'err', 'timeout', 'avg ms', 'out tok']
  .map((label, index) => (index < 2 ? label.padEnd(24) : pad(label, 9)))
  .join('')
console.log(header)

let totalCalls = 0
let totalErrors = 0
for (const service of targets) {
  const prisma = clientFor(service)
  try {
    const rows = await prisma.llmCall.findMany({ where, select: { purpose: true, status: true, latencyMs: true, completionTokens: true } })
    if (rows.length === 0) continue
    const groups = new Map()
    for (const row of rows) {
      const entry = groups.get(row.purpose) ?? { calls: 0, ok: 0, err: 0, timeout: 0, latency: 0, tokens: 0 }
      entry.calls += 1
      entry.latency += row.latencyMs
      entry.tokens += row.completionTokens ?? 0
      if (row.status === 'OK' || row.status === 'FALLBACK') entry.ok += 1
      else if (row.status === 'TIMEOUT') entry.timeout += 1
      else entry.err += 1
      groups.set(row.purpose, entry)
    }
    for (const [purpose, entry] of [...groups.entries()].sort((a, b) => b[1].calls - a[1].calls)) {
      totalCalls += entry.calls
      totalErrors += entry.err + entry.timeout
      console.log(
        shorten(service, 23).padEnd(24) +
          shorten(purpose, 23).padEnd(24) +
          [entry.calls, entry.ok, entry.err, entry.timeout, Math.round(entry.latency / entry.calls), entry.tokens]
            .map((value) => pad(value, 9))
            .join(''),
      )
    }
  } finally {
    await prisma.$disconnect()
  }
}

if (totalCalls === 0) {
  console.log(`（最近 ${options.since} 没有记录：服务没启动、开关是替身，或确实没人用）`)
} else {
  console.log(`\n合计 ${totalCalls} 次调用，失败/超时 ${totalErrors} 次`)
}
