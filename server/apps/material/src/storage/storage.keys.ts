/**
 * 存储键布局与解析集中在同一处：上传写入、签名读取、URL 拼装都走这里，
 * 任何一处格式变化都不会造成「写进去读不出来」。
 *
 * 布局：uploads/{childId}/{fileName}
 *   教辅原始文件（照片/PDF/Word），解析中间产物（页图、中间 PDF）不落存储——
 *   它们只活在工作目录，确认页回看的始终是用户上传的原图。
 */
import type { MaterialSourceType } from '@learna/contracts'

/** 文件名允许中文与常用 ASCII（教辅原名常带中文），禁路径穿越（..／斜杠）与隐藏文件。 */
const FILE_NAME_RE = /^[0-9A-Za-z\p{L}\p{N}][\p{L}\p{N}._-]{0,127}$/u
const CHILD_ID_RE = /^[0-9A-HJKMNP-TV-Z]{26}$/

/** 原始文件名 → 存储键；不合法返回 null，由调用方回 400。 */
export function uploadKey(childId: string, materialId: string, originalName: string): string | null {
  if (!CHILD_ID_RE.test(childId)) return null
  if (!FILE_NAME_RE.test(originalName) || originalName.includes('..')) return null
  return `uploads/${childId}/${materialId}-${originalName}`
}

/** 由 URL 段还原存储键（URL 里 childId/fileName 两段）；不合法返回 null，由调用方回 403。 */
export function storageKeyOf(childId: string, fileName: string): string | null {
  if (!CHILD_ID_RE.test(childId)) return null
  if (!FILE_NAME_RE.test(fileName) || fileName.includes('..')) return null
  return `uploads/${childId}/${fileName}`
}

/** 按扩展名与内容嗅探归类来源类型（PDF 数字版/扫描版在管线里再细分）。 */
export function sourceTypeOf(fileName: string, mimetype: string): MaterialSourceType | null {
  const lower = fileName.toLowerCase()
  if (lower.endsWith('.pdf') || mimetype === 'application/pdf') return 'PDF'
  if (lower.endsWith('.doc') || lower.endsWith('.docx') || lower.endsWith('.rtf') || lower.endsWith('.odt')) return 'WORD'
  if (mimetype.startsWith('image/')) return 'PHOTO'
  if (lower.endsWith('.txt') || lower.endsWith('.md') || mimetype.startsWith('text/')) return 'TEXT'
  return null
}

/** 客户端可见的文件类型标签（详情页展示用），与存储扩展名无关。 */
export function fileLabel(fileName: string): string {
  const dot = fileName.lastIndexOf('.')
  const ext = dot >= 0 ? fileName.slice(dot + 1).toLowerCase() : ''
  if (['png', 'jpg', 'jpeg', 'heic', 'webp'].includes(ext)) return 'IMAGE'
  if (ext === 'pdf') return 'PDF'
  if (['doc', 'docx', 'rtf', 'odt'].includes(ext)) return 'WORD'
  if (['txt', 'md'].includes(ext)) return 'TEXT'
  return ext.toUpperCase() || 'UNKNOWN'
}

/** multer/busboy 按 latin1 解析 multipart 的 filename header，中文文件名会乱码；
 * 按字节还原 UTF-8。还原结果不合法（双重建制解析等异常）时保原值，由上层校验拦。 */
export function decodeFileName(raw: string): string {
  const restored = Buffer.from(raw, 'latin1').toString('utf8')
  const valid = /^[0-9A-Za-z\p{L}\p{N}][\p{L}\p{N}._-]{0,127}$/u
  return valid.test(restored) ? restored : raw
}
