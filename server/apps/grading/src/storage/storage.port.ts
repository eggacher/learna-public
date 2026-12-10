/**
 * 图片存储端口（技术决策 D9 的对象存储抽象）。
 * 首版为服务端本地磁盘；后续切 OSS/CDN 只换适配器，客户端 URL 形状不变。
 */
export const STORAGE = Symbol('GRADING_STORAGE')

/** 签名地址的可选展示参数：适配器按自身能力决定是否生效（本地磁盘忽略）。 */
export interface SignedUrlOptions {
  /** 展示宽度上限（像素）：对象存储走服务端缩放，控制报告图片体积。 */
  maxWidth?: number
}

export interface StoragePort {
  /** 将新对象逻辑键标记为当前写入位置，标记必须持久化。 */
  keyForWrite(key: string): string
  /** 写入不可变对象；同 key 重复写入视为错误（图片内容永久保留，不覆盖）。 */
  put(key: string, content: Buffer, contentType: string): Promise<void>
  /** 读取对象内容；不存在时抛 STORAGE_NOT_FOUND。 */
  read(key: string): Promise<{ content: Buffer; contentType: string }>
  /** 生成短时效签名地址；过期需重新查询报告换取新地址。 */
  signedUrl(key: string, ttlSec: number, options?: SignedUrlOptions): string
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
