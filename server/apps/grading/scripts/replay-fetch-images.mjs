/**
 * S16 回放数据准备：从生产 OSS 拉取已完成报告的整页原图到本地。
 * 用法：node scripts/replay-fetch-images.mjs（仓库根 .env 提供 OSS 凭据）
 */
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import OSS from 'ali-oss'

const envText = readFileSync(new URL('../../../../.env', import.meta.url), 'utf8')
const env = Object.fromEntries(
  envText.split('\n').filter((line) => line.includes('=') && !line.startsWith('#')).map((line) => {
    const idx = line.indexOf('=')
    return [line.slice(0, idx), line.slice(idx + 1)]
  }),
)

const client = new OSS({
  region: env.OSS_REGION,
  bucket: env.OSS_BUCKET,
  accessKeyId: env.OSS_ACCESS_KEY_ID,
  accessKeySecret: env.OSS_ACCESS_KEY_SECRET,
})

const reports = readFileSync('/tmp/replay-images.jsonl', 'utf8')
  .split('\n').filter((line) => line.trim() !== '').map((line) => JSON.parse(line))
mkdirSync('/tmp/learna-replay', { recursive: true })

for (const report of reports) {
  const target = `/tmp/learna-replay/${report.reportId}.jpg`
  const object = await client.get(report.storageKey)
  writeFileSync(target, object.content)
  console.log(`${report.reportId} -> ${target} (${Math.round(object.content.length / 1024)}KB)`)
}
