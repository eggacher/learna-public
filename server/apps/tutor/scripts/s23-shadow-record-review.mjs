/** S23 隔离基线的离线复核回写：仅操作指定 scratch 数据库，不改变产物 READY 状态或生产。 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadEnv } from '@server/http'
import { PrismaClient } from '../src/generated/client/index.js'

const runId = 'baseline-1795711497'
const containerName = `learna-s23-shadow-${runId}`
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const resultDir = resolve(root, 'docs/research/S23-影子基线-结果')
const reviewedReportPath = resolve(resultDir, 'reviewed-checkreports.json')
if (existsSync(reviewedReportPath)) {
  throw new Error('已存在复核报告，拒绝重复回写')
}
const baseline = JSON.parse(readFileSync(resolve(resultDir, 'results.json'), 'utf8'))
const review = JSON.parse(readFileSync(resolve(resultDir, 'reviews.json'), 'utf8'))
if (baseline.runId !== runId || baseline.mode !== 'real' || baseline.corpusHash !== '531d8a5ec62d5fe4de678b45577a40fb2b0c9b319f21bc1883ccabad29ecb2f3') {
  throw new Error('基线批次或题集指纹不符，拒绝回写')
}
const ports = JSON.parse(execFileSync('docker', ['inspect', '--format', '{{json .NetworkSettings.Ports}}', containerName], { encoding: 'utf8' }))
const binding = ports['5432/tcp']
if (!Array.isArray(binding) || binding.length !== 1 || binding[0].HostIp !== '127.0.0.1' || binding[0].HostPort !== '5434') {
  throw new Error('指定 scratch 容器未绑定独立本地端口 5434，拒绝回写')
}
loadEnv()
const sourceUrl = process.env.TUTOR_DATABASE_URL
if (!sourceUrl || !sourceUrl.includes('@localhost:5432/')) {
  throw new Error('日常数据库地址不符合安全改写规则，拒绝回写')
}
const targetUrl = sourceUrl.replace('@localhost:5432/', '@localhost:5434/')
const prisma = new PrismaClient({ datasources: { db: { url: targetUrl } } })
const reviewById = new Map(review.cases.map((item) => [item.id, item]))
const targets = baseline.records.filter((item) => item.shadow?.ok === true)
if (targets.length !== 4 || targets.some((item) => !item.shadowArtifact?.artifactId || !reviewById.has(item.id))) {
  throw new Error('就绪 shadow 产物或复核记录数量不符合本批次，拒绝回写')
}
try {
  const updated = await prisma.$transaction(async (transaction) => {
    const records = []
    for (const target of targets) {
      const row = await transaction.animationArtifact.findUniqueOrThrow({ where: { artifactId: target.shadowArtifact.artifactId } })
      const current = row.checkReport
      const result = reviewById.get(target.id)
      if (row.kind !== 'free-page' || row.status !== 'READY' || !current || typeof current !== 'object' || !Array.isArray(current.checks)
        || current.checks.some((check) => String(check.name).startsWith('offline-review-')) || result.visual !== 'issues') {
        throw new Error(`产物 ${target.id} 状态不符或已复核，拒绝重复回写`)
      }
      const next = {
        ...current,
        checks: [
          ...current.checks,
          { name: 'offline-review-bounds-390px', pass: true, detail: '助手对三时刻截图初审未见明显越界；仅限采样视口，待用户复核。' },
          { name: 'offline-review-visual-390px', pass: false, detail: `助手初审发现问题，待用户复核：${result.notes}` },
        ],
      }
      await transaction.animationArtifact.update({ where: { artifactId: row.artifactId }, data: { checkReport: next } })
      records.push({ id: target.id, artifactId: row.artifactId, statusUnchanged: row.status, checkReport: next })
    }
    return records
  })
  writeFileSync(reviewedReportPath, JSON.stringify({ runId, records: updated }, null, 2), { flag: 'wx' })
  console.log(`已将 ${updated.length} 份离线初审写入指定隔离库检查报告；原始 READY 状态不变。`)
} finally {
  await prisma.$disconnect()
}
