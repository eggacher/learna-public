/**
 * 资料文件存储端口（D9 对象存储抽象，与 S4/S5 同构）：首版本地磁盘，
 * 后续切 OSS/CDN 只换适配器。key 是安全相对路径，签名 URL 供确认页与详情页回看原图。
 */
export const STORAGE = Symbol('MATERIAL_STORAGE')

export interface StoragePort {
  /** 写入不可变对象；同 key 重复写入视为错误（文件内容永久保留，不覆盖）。 */
  put(key: string, content: Buffer, contentType: string): Promise<void>
  /** 读取对象内容；不存在时抛 STORAGE_NOT_FOUND。 */
  read(key: string): Promise<{ content: Buffer; contentType: string }>
  /** 删除对象（取消/删除资料时清理原图）；不存在时静默成功。 */
  remove(key: string): Promise<void>
  /** 生成短时效签名地址；过期需重新查询详情换取新地址。 */
  signedUrl(key: string, ttlSec: number): string
  /** 校验签名；失败返回 false，由调用方回 403，不泄露具体原因。 */
  verify(key: string, expiresAt: number, signature: string): boolean
}

/** 存储键必须是安全相对路径：不允许绝对路径、上跳或控制字符；
 * 教辅文件名含中文（如「四上英语知识清单.txt」），用 unicode 字母/数字类放宽。 */
export function assertSafeKey(key: string): void {
  const valid =
    key.length > 0 &&
    key.length <= 200 &&
    /^[0-9A-Za-z_][\p{L}\p{N}_\-/.]*$/u.test(key) &&
    !key.includes('..') &&
    !key.includes('//') &&
    !key.endsWith('/')
  if (!valid) throw new Error('STORAGE_INVALID_KEY')
}
