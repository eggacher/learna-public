/**
 * 同题判定用的题目指纹（拍板 1）。
 *
 * 只做不影响题意的规范化：折叠全角/空白、去题号前缀与页眉页脚残留。
 * 必须保留数字、单位、否定词、比较符、选项与图表标记 —— 这些一改就是另一道题，
 * 为了命中率删掉它们会造成误合并，比漏合并更严重。
 * 知识点、题型、题干长度、作答内容不参与指纹（拍板 1：作答不同不改变原题身份）。
 */
import { createHash } from 'node:crypto'

/** 题号前缀：`1.`、`（2）`、`(3)`、`第4题`、`①` */
const QUESTION_NUMBER_PREFIX = /^\s*(?:第\s*\d+\s*题|[（(]\s*\d+\s*[)）]|\d+\s*[.、．)）]|[①-⑳])\s*/u

/** 图表占位标记：没有它，纯文本相同的两题会被当成同一道。 */
export const DIAGRAM_MARKER = '[[图]]'

export function normalizeQuestion(question: string): string {
  let text = question.normalize('NFKC')
  // 全角标点与字母在 NFKC 后已归一到半角，这里只需处理空白与题号。
  text = text.replace(QUESTION_NUMBER_PREFIX, '')
  text = text.replace(/\s+/g, '')
  return text.replace(/^[，。、；：]+|[，。、；：]+$/gu, '')
}

/** 保留显著特征的指纹：图表存在与否单独进串，避免「同文不同图」被合并。 */
export function fingerprintOf(question: string, hasDiagram: boolean): string {
  const normalized = normalizeQuestion(question)
  const marked = hasDiagram ? `${normalized}${DIAGRAM_MARKER}` : normalized
  return createHash('sha256').update(marked).digest('hex')
}
