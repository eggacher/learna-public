/** OSS 适配器单元测试：签名格式、缩放参数、不可变写入与错误归一（不触云）。 */
import { describe, expect, it, vi } from 'vitest'
import {
  buildCdnAuthKey,
  buildCdnSignedUrl,
  createOssStorage,
  type OssClient,
  type OssStorageOptions,
} from '../src/storage/oss-storage'

const baseOptions: OssStorageOptions = {
  region: 'oss-cn-hangzhou',
  bucket: 'example-bucket',
  accessKeyId: 'ak',
  accessKeySecret: 'sk',
}

function fakeClient(): OssClient & { puts: unknown[][]; urls: unknown[][] } {
  const puts: unknown[][] = []
  const urls: unknown[][] = []
  return {
    puts,
    urls,
    async put(key, content, headers) {
      puts.push([key, content, headers])
    },
    async get(key) {
      if (key === 'images/CHILD/FOUND.jpg') {
        return { content: Buffer.from('png-bytes'), res: { headers: { 'content-type': 'image/jpeg' } } }
      }
      throw new Error('NoSuchKey')
    },
    signatureUrl(key, options) {
      urls.push([key, options])
      return `https://example-bucket.oss-cn-hangzhou.aliyuncs.com/${key}?signed=1`
    },
  }
}

describe('OSS 适配器', () => {
  it('CDN A 类型签名：md5 覆盖路径-时间-rand-uid-主KEY（固定向量）', () => {
    const authKey = buildCdnAuthKey('test-cdn-key', '/processed/CHILD01/REPORT.jpg', 1770000000, 'abc123')
    expect(authKey).toBe(`1770000000-abc123-0-90ee3cb78ea26288add51c3c3f369e14`)
  })

  it('CDN 地址：可由 auth_key 段复原签名，缩放参数附加但不参与签名', () => {
    const url = buildCdnSignedUrl('https://cdn.example.com/', 'test-cdn-key', 'processed/CHILD01/R.jpg', 1770000000, {
      maxWidth: 1600,
    })
    expect(url.startsWith('https://cdn.example.com/processed/CHILD01/R.jpg?auth_key=')).toBe(true)
    const params = new URLSearchParams(url.split('?')[1])
    const [ts, rand, uid, digest] = (params.get('auth_key') ?? '').split('-')
    expect(Number(ts)).toBe(1770000000)
    // 从 URL 段复原的签名与纯函数一致：边缘按同一算法验签。
    expect(buildCdnAuthKey('test-cdn-key', '/processed/CHILD01/R.jpg', Number(ts), rand, uid)).toBe(
      params.get('auth_key'),
    )
    expect(digest).toHaveLength(32)
    expect(params.get('x-oss-process')).toBe('image/resize,w_1600/format,jpg/quality,q_80')
  })

  it('缩放档位：小图不带质量参数，大图补 q_80，未指定则不附加', () => {
    const thumbnail = buildCdnSignedUrl('https://img.x.com', 'k', 'a/b.jpg', 100, { maxWidth: 400 })
    expect(thumbnail).toContain('x-oss-process=image%2Fresize%2Cw_400%2Fformat%2Cjpg')
    const full = buildCdnSignedUrl('https://img.x.com', 'k', 'a/b.jpg', 100)
    expect(full).not.toContain('x-oss-process')
  })

  it('CDN 模式 signedUrl 走边缘地址；OSS 直连模式把缩放参数交给 SDK 签名', () => {
    const client = fakeClient()
    const cdn = createOssStorage(
      { ...baseOptions, cdn: { baseUrl: 'https://cdn.example.com', authKey: 'edge-key' } },
      client,
    )
    expect(cdn.signedUrl('processed/C/R.jpg', 600, { maxWidth: 400 })).toContain('cdn.example.com')
    expect(client.urls).toHaveLength(0)

    const direct = createOssStorage(baseOptions, client)
    direct.signedUrl('processed/C/R.jpg', 600, { maxWidth: 400 })
    expect(client.urls[0]).toEqual([
      'processed/C/R.jpg',
      { expires: 600, version: 'v4', process: 'image/resize,w_400/format,jpg' },
    ])
    direct.signedUrl('processed/C/R.jpg', 600)
    expect(client.urls[1]).toEqual(['processed/C/R.jpg', { expires: 600, version: 'v4' }])
  })

  it('put 携带 forbid-overwrite 与私有缓存头；read 归一 404；verify 恒 false', async () => {
    const client = fakeClient()
    const storage = createOssStorage(baseOptions, client)
    await storage.put('images/CHILD/A.jpg', Buffer.from('x'), 'image/jpeg')
    expect(client.puts[0]?.[0]).toBe('images/CHILD/A.jpg')
    expect(client.puts[0]?.[2]).toEqual({ headers: {
      'content-type': 'image/jpeg',
      'x-oss-forbid-overwrite': 'true',
      'cache-control': 'private, max-age=86400, immutable',
    } })

    const found = await storage.read('images/CHILD/FOUND.jpg')
    expect(found.contentType).toBe('image/jpeg')
    await expect(storage.read('images/CHILD/MISSING.jpg')).rejects.toThrow('STORAGE_NOT_FOUND')
    expect(storage.verify('k', 1, 'sig')).toBe(false)
  })

  it('非法存储键在三个入口都被拒绝', async () => {
    const storage = createOssStorage(baseOptions, fakeClient())
    await expect(storage.put('../escape.jpg', Buffer.from('x'), 'image/jpeg')).rejects.toThrow(
      'STORAGE_INVALID_KEY',
    )
    await expect(storage.read('../escape.jpg')).rejects.toThrow('STORAGE_INVALID_KEY')
    expect(() => storage.signedUrl('../escape.jpg', 600)).toThrow('STORAGE_INVALID_KEY')
  })

  it('直连模式读失败也归一为 STORAGE_NOT_FOUND（SDK 错误形状不外泄）', async () => {
    const client = fakeClient()
    vi.spyOn(client, 'get').mockRejectedValue(new Error('getaddrinfo ENOTFOUND'))
    const storage = createOssStorage(baseOptions, client)
    await expect(storage.read('images/CHILD/FOUND.jpg')).rejects.toThrow('STORAGE_NOT_FOUND')
  })
})
