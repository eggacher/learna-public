/** 混合存储：旧图、本地新图和 OSS 新图按持久化键路由，切换写入策略不影响读取。 */
import { describe, expect, it, vi } from 'vitest'
import { createHybridStorage } from '../src/storage/hybrid-storage'
import { createMemoryStorage } from './memory-storage'

describe('批改图片存储迁移与回滚', () => {
  it('旧键继续访问本地；OSS 键切回本地写入后仍可读、可签名', async () => {
    const local = createMemoryStorage()
    const oss = createMemoryStorage()
    const legacyKey = 'images/child/legacy.jpg'
    await local.put(legacyKey, Buffer.from('legacy'), 'image/jpeg')
    const migrated = createHybridStorage(local, oss, 'oss')
    const newKey = migrated.keyForWrite('images/child/new.jpg')
    expect(newKey).not.toBe(legacyKey)
    await migrated.put(newKey, Buffer.from('new'), 'image/jpeg')
    expect((await migrated.read(legacyKey)).content.toString()).toBe('legacy')
    expect((await migrated.read(newKey)).content.toString()).toBe('new')
    const rolledBack = createHybridStorage(local, oss, 'local')
    expect(rolledBack.keyForWrite('images/child/later.jpg')).toBe('images/child/later.jpg')
    expect((await rolledBack.read(newKey)).content.toString()).toBe('new')
    const signOss = vi.spyOn(oss, 'signedUrl')
    const signLocal = vi.spyOn(local, 'signedUrl')
    rolledBack.signedUrl(newKey, 600)
    rolledBack.signedUrl(legacyKey, 600)
    expect(signOss).toHaveBeenCalledWith(newKey, 600, undefined)
    expect(signLocal).toHaveBeenCalledWith(legacyKey, 600, undefined)
    expect(rolledBack.verify(legacyKey, 1, 'old-signature')).toBe(true)
    expect(rolledBack.verify(newKey, 1, 'old-signature')).toBe(false)
  })
})
