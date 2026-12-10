/** 签名地址纯函数：只验算签名与过期，不碰存储与网络。 */
import { describe, expect, it } from 'vitest'
import { buildSignedFileUrl, createSignature, verifySignature } from '../src/storage/signed-url'

const secret = 'test-secret'
const key = 'images/01ABC/01DEF.jpg'
// 固定未来时间戳，避免用例随系统时间漂移而失败。
const future = Math.floor(Date.now() / 1000) + 600

describe('签名地址', () => {
  it('正确签名可通过校验', () => {
    const sig = createSignature(secret, key, future)
    expect(verifySignature(secret, key, future, sig)).toBe(true)
  })

  it('换 key 后原签名失效：防止把签名挪到别人的图片上', () => {
    const sig = createSignature(secret, key, future)
    expect(verifySignature(secret, 'images/01ABC/OTHER.jpg', future, sig)).toBe(false)
  })

  it('改过期时间后原签名失效：无法延长有效期', () => {
    const sig = createSignature(secret, key, future)
    expect(verifySignature(secret, key, future + 3600, sig)).toBe(false)
  })

  it('换密钥后签名失效', () => {
    const sig = createSignature(secret, key, future)
    expect(verifySignature('other-secret', key, future, sig)).toBe(false)
  })

  it('非整数或零过期时间直接拒绝', () => {
    const sig = createSignature(secret, key, future)
    expect(verifySignature(secret, key, 0, sig)).toBe(false)
    expect(verifySignature(secret, key, 1.5, sig)).toBe(false)
  })

  it('签名长度不同时安全返回 false，不抛异常', () => {
    expect(verifySignature(secret, key, future, 'short')).toBe(false)
  })

  it('URL 按路径段编码，保留斜杠层级', () => {
    const sig = createSignature(secret, key, future)
    const url = buildSignedFileUrl('http://localhost:3000/', key, future, sig)
    expect(url).toBe(`http://localhost:3000/api/v1/grading-files/${key}?exp=${future}&sig=${sig}`)
  })
})
