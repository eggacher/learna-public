/** argon2id 密码哈希（默认参数即 OWASP 推荐值：19456 KiB / timeCost 2 / parallelism 1） */
import { hash, verify } from '@node-rs/argon2'

export async function hashPassword(plain: string): Promise<string> {
  return hash(plain)
}

export async function verifyPassword(passwordHash: string, plain: string): Promise<boolean> {
  return verify(passwordHash, plain)
}
