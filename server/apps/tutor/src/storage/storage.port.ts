/**
 * 对话媒体存储端口（D9 对象存储抽象，与 S4/S5 同构）。
 * 首版为服务端本地磁盘；换 OSS 只换适配器，客户端 URL 形状不变。
 */
export const STORAGE = Symbol('TUTOR_STORAGE')

export interface StoragePort {
  /** 写入不可变对象；同 key 重复写入视为错误（媒体内容不可覆盖）。 */
  put(key: string, content: Buffer, contentType: string): Promise<void>
  /** 覆盖写：仅限内容寻址快照的重生成（如动画 HTML）；媒体一律走 put。 */
  putReplace(key: string, content: Buffer, contentType: string): Promise<void>
  /** 读取对象内容；不存在时抛 STORAGE_NOT_FOUND。 */
  read(key: string): Promise<{ content: Buffer; contentType: string }>
  /** 生成短时效签名地址；过期需重新查询换算。 */
  signedUrl(key: string, ttlSec: number): string
  /** 校验签名；失败返回 false，由调用方回 403，不泄露具体原因。 */
  verify(key: string, expiresAt: number, signature: string): boolean
}

/** 存储键必须是安全相对路径：不允许绝对路径、上跳或控制字符。 */
export function assertSafeKey(key: string): void {
  const valid =
    key.length > 0 &&
    key.length <= 200 &&
    /^[A-Za-z0-9_][A-Za-z0-9_\-/.]*$/.test(key) &&
    !key.includes('..') &&
    !key.includes('//') &&
    !key.endsWith('/')
  if (!valid) throw new Error('STORAGE_INVALID_KEY')
}
