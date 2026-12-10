/**
 * 短时效签名地址：HMAC-SHA256(secret, `${key}\n${expiresAt}`)，base64url 编码。
 * 用纯函数实现，便于单测覆盖过期、篡改 key、篡改签名三种失败。
 */
import { createHmac, timingSafeEqual } from 'node:crypto'

const sign = (secret: string, key: string, expiresAt: number): string =>
  createHmac('sha256', secret).update(`${key}\n${expiresAt}`).digest('base64url')

export function createSignature(secret: string, key: string, expiresAt: number): string {
  return sign(secret, key, expiresAt)
}

/** 恒定时间比较，避免签名被逐字节试探。 */
export function verifySignature(
  secret: string,
  key: string,
  expiresAt: number,
  signature: string,
): boolean {
  if (!Number.isInteger(expiresAt) || expiresAt <= 0) return false
  const expected = sign(secret, key, expiresAt)
  const a = Buffer.from(expected)
  const b = Buffer.from(signature)
  return a.length === b.length && timingSafeEqual(a, b)
}

/** 拼出对客户端可见的绝对地址；baseUrl 为网关地址，路径固定 /api/v1/material-files。 */
export function buildSignedFileUrl(
  baseUrl: string,
  key: string,
  expiresAt: number,
  signature: string,
): string {
  const encodedKey = key
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/')
  return `${baseUrl.replace(/\/+$/, '')}/api/v1/material-files/${encodedKey}?exp=${expiresAt}&sig=${signature}`
}
