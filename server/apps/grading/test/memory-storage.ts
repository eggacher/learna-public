/** 测试用内存存储：与生产 StoragePort 同接口，不碰文件系统。 */
import { createHmac } from 'node:crypto'
import type { StoragePort } from '../src/storage/storage.port'

export interface MemoryStorage extends StoragePort {
  files: Map<string, { content: Buffer; contentType: string }>
}

export function createMemoryStorage(): MemoryStorage {
  const files = new Map<string, { content: Buffer; contentType: string }>()
  return {
    files,
    keyForWrite(key) {
      return key
    },
    async put(key, content, contentType) {
      if (files.has(key)) throw new Error('EEXIST: file already exists')
      files.set(key, { content: Buffer.from(content), contentType })
    },
    async read(key) {
      const hit = files.get(key)
      if (!hit) throw new Error('STORAGE_NOT_FOUND')
      return { content: hit.content, contentType: hit.contentType }
    },
    signedUrl(key, ttlSec) {
      const exp = Math.floor(Date.now() / 1000) + ttlSec
      const sig = createHmac('sha256', 'test').update(`${key}\n${exp}`).digest('base64url')
      return `http://localhost:3000/api/v1/grading-files/${key}?exp=${exp}&sig=${sig}`
    },
    verify() {
      return true
    },
  }
}
