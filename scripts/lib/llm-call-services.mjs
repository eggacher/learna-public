/**
 * 六个服务的 LlmCall 取数配置（S19）：每个服务在自己的 schema 里，
 * 连接串与 Prisma 客户端都按服务区分；两个查询脚本共用这张表。
 */
import { createRequire } from 'node:module'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

export const SERVICES = {
  tutor: { databaseUrlEnv: 'TUTOR_DATABASE_URL', client: '../../server/apps/tutor/src/generated/client' },
  mistake: { databaseUrlEnv: 'MISTAKE_DATABASE_URL', client: '../../server/apps/mistake/src/generated/client' },
  review: { databaseUrlEnv: 'REVIEW_DATABASE_URL', client: '../../server/apps/review/src/generated/client' },
  material: { databaseUrlEnv: 'MATERIAL_DATABASE_URL', client: '../../server/apps/material/src/generated/client' },
  grading: { databaseUrlEnv: 'GRADING_DATABASE_URL', client: '../../server/apps/grading/src/generated/client' },
  task: { databaseUrlEnv: 'TASK_DATABASE_URL', client: '../../server/apps/task/src/generated/client' },
}

/** 载入根目录 .env（与 `pnpm migrate` 同款），返回指定服务的客户端工厂。 */
export function clientFor(service) {
  const spec = SERVICES[service]
  if (!spec) {
    throw new Error(`未知服务：${service}（可选：${Object.keys(SERVICES).join(' / ')}）`)
  }
  const envPath = resolve('.env')
  if (existsSync(envPath)) {
    process.loadEnvFile(envPath)
  }
  if (!process.env[spec.databaseUrlEnv]) {
    throw new Error(`缺少 ${spec.databaseUrlEnv}，请提供 ${service} 数据库连接`)
  }
  const require = createRequire(import.meta.url)
  const { PrismaClient } = require(spec.client)
  return new PrismaClient()
}

/** `--since 2h|7d` → 起始时间；格式不对直接报错，不静默当成全量。 */
export function sinceDate(raw) {
  if (!raw) return undefined
  const match = /^(\d+)([hd])$/.exec(raw)
  if (!match) throw new Error('--since 格式为 2h 或 7d')
  return new Date(Date.now() - Number(match[1]) * (match[2] === 'h' ? 3600000 : 86400000))
}
