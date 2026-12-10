/**
 * 存储键布局与解析集中在同一处：上传写入、签名读取、URL 拼装都走这里，
 * 任何一处格式变化都不会造成「写进去读不出来」。
 *
 * 布局：{kind}/{childId}/{fileName}
 *   images  对话里拍的题图（孩子消息一张）
 *   audio   按住说话的原始录音（转写后可编辑再发）
 */
export const STORAGE_KINDS = ['images', 'audio'] as const
export type StorageKind = (typeof STORAGE_KINDS)[number]

/** 文件名必须是安全字符，禁止路径穿越（..／斜杠）与隐藏文件。 */
const FILE_NAME_RE = /^[0-9A-Za-z][0-9A-Za-z._-]{0,127}$/
const CHILD_ID_RE = /^[0-9A-HJKMNP-TV-Z]{26}$/

/** 扩展名按真实字节判定的 contentType 来定，不信任客户端声明的文件名。 */
const EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'audio/mp4': 'm4a',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'audio/ogg': 'ogg',
}

export function mediaKey(kind: StorageKind, childId: string, mediaId: string, contentType: string): string {
  const extension = EXTENSIONS[contentType]
  if (!extension) throw new Error('STORAGE_UNSUPPORTED_CONTENT_TYPE')
  return `${kind}/${childId}/${mediaId}.${extension}`
}

/** 由 URL 三段还原存储键；任何不合法组合返回 null，由调用方回 403。 */
export function storageKeyOf(kind: string, childId: string, fileName: string): string | null {
  if (!(STORAGE_KINDS as readonly string[]).includes(kind)) return null
  if (!CHILD_ID_RE.test(childId)) return null
  if (!FILE_NAME_RE.test(fileName) || fileName.includes('..')) return null
  return `${kind}/${childId}/${fileName}`
}

/**
 * 动画产物键（S18）：内容寻址、无 childId 段（同题全网一份），
 * fileName = {fingerprint}.html；形状校验同媒体，防路径穿越。
 */
export function animationKeyOf(fileName: string): string | null {
  if (!FILE_NAME_RE.test(fileName) || fileName.includes('..')) return null
  return `animation/${fileName}`
}
