/** .env 加载：服务可在任意 workspace 目录启动，向上找根 .env */
import { existsSync } from 'node:fs'
import path from 'node:path'
import dotenv from 'dotenv'

export function loadEnv(cwd = process.cwd()): void {
  const candidates = [
    path.resolve(cwd, '.env'),
    path.resolve(cwd, '../.env'),
    path.resolve(cwd, '../../.env'),
    path.resolve(cwd, '../../../.env'),
  ]
  for (const file of candidates) {
    if (existsSync(file)) {
      dotenv.config({ path: file })
      return
    }
  }
}
