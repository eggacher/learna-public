/**
 * 存储键布局与解析集中在同一处：上传写入、签名读取、URL 拼装都走这里，
 * 任何一处格式变化都不会造成「写进去读不出来」。
 *
 * 布局：{kind}/{childId}/{fileName}
 *   photos  独立拍题上传的原图（DIRECT_PHOTO 来源）
 *   entries 从报告收录时留存的题图快照（跨服务只读拷贝，不直读 grading 磁盘）
 */
export const STORAGE_KINDS = ['photos', 'entries'] as const
export type StorageKind = (typeof STORAGE_KINDS)[number]

/** 文件名必须是安全字符，禁止路径穿越（..／斜杠）与隐藏文件。 */
const FILE_NAME_RE = /^[0-9A-Za-z][0-9A-Za-z._-]{0,127}$/
const CHILD_ID_RE = /^[0-9A-HJKMNP-TV-Z]{26}$/

function extensionOf(contentType: string): string {
  return contentType === 'image/png' ? 'png' : 'jpg'
}

export function photoKey(childId: string, photoId: string, contentType: string): string {
  return `photos/${childId}/${photoId}.${extensionOf(contentType)}`
}

export function entryImageKey(childId: string, mistakeId: string, contentType: string): string {
  return `entries/${childId}/${mistakeId}.${extensionOf(contentType)}`
}

/** 由 URL 三段还原存储键；任何不合法组合返回 null，由调用方回 403。 */
export function storageKeyOf(kind: string, childId: string, fileName: string): string | null {
  if (!(STORAGE_KINDS as readonly string[]).includes(kind)) return null
  if (!CHILD_ID_RE.test(childId)) return null
  if (!FILE_NAME_RE.test(fileName) || fileName.includes('..')) return null
  return `${kind}/${childId}/${fileName}`
}
