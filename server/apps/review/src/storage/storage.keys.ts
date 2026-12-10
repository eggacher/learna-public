/**
 * 存储键布局与解析集中在同一处：上传写入、签名读取、URL 拼装都走这里，
 * 任何一处格式变化都不会造成「写进去读不出来」。
 *
 * 布局：{kind}/{childId}/{fileName}
 *   answers 纸面作答照片（绑定 attempt 前是自由上传，提交时再绑定）
 */
export const STORAGE_KINDS = ['answers'] as const
export type StorageKind = (typeof STORAGE_KINDS)[number]

/** 文件名必须是安全字符，禁止路径穿越（..／斜杠）与隐藏文件。 */
const FILE_NAME_RE = /^[0-9A-Za-z][0-9A-Za-z._-]{0,127}$/
const CHILD_ID_RE = /^[0-9A-HJKMNP-TV-Z]{26}$/

function extensionOf(contentType: string): string {
  return contentType === 'image/png' ? 'png' : 'jpg'
}

export function answerImageKey(childId: string, imageId: string, contentType: string): string {
  return `answers/${childId}/${imageId}.${extensionOf(contentType)}`
}

/** 由 URL 三段还原存储键；任何不合法组合返回 null，由调用方回 403。 */
export function storageKeyOf(kind: string, childId: string, fileName: string): string | null {
  if (!(STORAGE_KINDS as readonly string[]).includes(kind)) return null
  if (!CHILD_ID_RE.test(childId)) return null
  if (!FILE_NAME_RE.test(fileName) || fileName.includes('..')) return null
  return `${kind}/${childId}/${fileName}`
}
