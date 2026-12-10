/**
 * 本地磁盘存储适配器（S4 拍板的首版形态，与 grading/mistake 同构）。
 * 以 key 映射为 rootDir 下的文件，contentType 记录在同名 .meta.json，
 * 保证进程重启后读取行为不变；后续换 OSS 时不需要改调用方。
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { buildSignedFileUrl, createSignature, verifySignature } from './signed-url'
import { assertSafeKey, type StoragePort } from './storage.port'

/** 签名有效期默认 10 分钟：够打开图片与音频，又不至于长期可分享。 */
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

  const writeSnapshot = async (key: string, content: Buffer, contentType: string, refuseExisting: boolean): Promise<void> => {
    const target = resolvePath(key)
    await mkdir(path.dirname(target), { recursive: true })
    // wx：已存在即失败。媒体不可变，避免重复上传静默覆盖；内容寻址快照的重生成走 putReplace。
    await writeFile(target, content, { flag: refuseExisting ? 'wx' : 'w' })
    await writeFile(`${target}.meta.json`, JSON.stringify({ contentType }), 'utf8')
  }

  return {
    async put(key, content, contentType) {
      await writeSnapshot(key, content, contentType, true)
    },

    async putReplace(key, content, contentType) {
      await writeSnapshot(key, content, contentType, false)
    },

    async read(key) {
      const target = resolvePath(key)
      try {
        const content = await readFile(target)
        let contentType = 'application/octet-stream'
        try {
          const meta = JSON.parse(await readFile(`${target}.meta.json`, 'utf8')) as {
            contentType?: string
          }
          if (typeof meta.contentType === 'string') contentType = meta.contentType
        } catch {
          // 元信息缺失不阻断读取：媒体本身仍是有效内容。
        }
        return { content, contentType }
      } catch {
        throw new Error('STORAGE_NOT_FOUND')
      }
    },

    signedUrl(key, ttlSec) {
      const expiresAt = Math.floor(Date.now() / 1000) + ttlSec
      const signature = createSignature(options.secret, key, expiresAt)
      return buildSignedFileUrl(options.publicBaseUrl, key, expiresAt, signature)
    },

    verify(key, expiresAt, signature) {
      if (expiresAt * 1000 < Date.now()) return false
      return verifySignature(options.secret, key, expiresAt, signature)
    },
  }
}
