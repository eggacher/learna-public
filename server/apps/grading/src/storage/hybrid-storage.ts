/** 按持久化键路由本地与 OSS；切换写入策略不改变既有对象的位置。 */
import { assertSafeKey, type StoragePort } from './storage.port'

const OSS_KEY_PREFIX = 'oss/'

export function createHybridStorage(
  local: StoragePort,
  oss: StoragePort,
  writeTarget: 'local' | 'oss',
): StoragePort {
  function storageForKey(key: string): StoragePort {
    assertSafeKey(key)
    return key.startsWith(OSS_KEY_PREFIX) ? oss : local
  }

  return {
    keyForWrite(key) {
      assertSafeKey(key)
      if (key.startsWith(OSS_KEY_PREFIX)) {
        throw new Error('STORAGE_INVALID_KEY')
      }
      return writeTarget === 'oss' ? `${OSS_KEY_PREFIX}${key}` : key
    },
    async put(key, content, contentType) {
      await storageForKey(key).put(key, content, contentType)
    },
    async read(key) {
      return storageForKey(key).read(key)
    },
    signedUrl(key, ttlSec, options) {
      return storageForKey(key).signedUrl(key, ttlSec, options)
    },
    verify(key, expiresAt, signature) {
      // 网关路由仅用于旧本地链接；OSS 链接由 CDN 或 OSS 自行鉴权。
      return !key.startsWith(OSS_KEY_PREFIX) && local.verify(key, expiresAt, signature)
    },
  }
}
