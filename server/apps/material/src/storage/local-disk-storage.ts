/**
 * 本地磁盘存储适配器（D9 首版拍板：本地磁盘，与 S4/S5 同构）。
 * 以 key 映射为 rootDir 下的文件，contentType 记录在同名 .meta.json，
 * 保证进程重启后读取行为不变；后续换 OSS 时不需要改调用方。
 */
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { buildSignedFileUrl, createSignature, verifySignature } from './signed-url'
import { assertSafeKey, type StoragePort } from './storage.port'

/** 签名有效期默认 10 分钟：够打开确认页与详情页，又不至于长期可分享。 */
export const DEFAULT_SIGNED_URL_TTL_SEC = 600

export interface LocalDiskStorageOptions {
  rootDir: string
  /** 对外网关地址，用于拼签名 URL。 */
  publicBaseUrl: string
  secret: string
  ttlSec?: number
}

export function createLocalDiskStorage(options: LocalDiskStorageOptions): StoragePort {
  const root = path.resolve(options.rootDir)
  const ttl = options.ttlSec ?? DEFAULT_SIGNED_URL_TTL_SEC

  const resolvePath = (key: string): string => {
    assertSafeKey(key)
    const target = path.resolve(root, key)
    // 双保险：即使 assertSafeKey 有疏漏，也不允许访问根目录之外。
    if (target !== root && !target.startsWith(root + path.sep)) throw new Error('STORAGE_INVALID_KEY')
    return target
  }

  return {
    async put(key, content, contentType) {
      const target = resolvePath(key)
      await mkdir(path.dirname(target), { recursive: true })
      // wx：已存在即失败。文件不可变，避免重复上传静默覆盖。
      await writeFile(target, content, { flag: 'wx' })
      await writeFile(`${target}.meta.json`, JSON.stringify({ contentType }), 'utf8')
    },
    async read(key) {
      const target = resolvePath(key)
      try {
        const content = await readFile(target)
        const meta = JSON.parse(await readFile(`${target}.meta.json`, 'utf8')) as { contentType?: string }
        return { content, contentType: meta.contentType ?? 'application/octet-stream' }
      } catch {
        throw new Error('STORAGE_NOT_FOUND')
      }
    },
    async remove(key) {
      const target = resolvePath(key)
      // 不存在视为已删（取消竞争：worker 与用户删除同时发生时不报错）
      await rm(target, { force: true })
      await rm(`${target}.meta.json`, { force: true })
    },
    signedUrl(key, ttlSec) {
      const expiresAt = Math.floor(Date.now() / 1000) + (ttlSec ?? ttl)
      const signature = createSignature(options.secret, key, expiresAt)
      return buildSignedFileUrl(options.publicBaseUrl, key, expiresAt, signature)
    },
    verify(key, expiresAt, signature) {
      return verifySignature(options.secret, key, expiresAt, signature)
    },
  }
}
