/**
 * 会话工具白名单：模型选择动作与参数，服务端只允许把本会话里真实出现的词交给确认卡。
 * 执行结果带固定原因码（S32）：被拒绝也要留痕，否则「模型选得准不准」无从统计。
 */
import { createHash } from 'node:crypto'
import type { DictationWordCard } from '@learna/contracts'
import type { HistoryMessage } from './context-budget'

/** 白名单之外或缺名字的调用一律记成这个名字：模型给的任意字符串不进记录与指标标签。 */
export const UNKNOWN_TOOL_NAME = 'UNKNOWN'

/** 拒绝原因：参数形状不对 / 引用的轮次不是小书童的回复 / 词不是上文原样摘录 / 不在白名单。 */
export type ConversationToolRejection = 'INVALID_ARGS' | 'BAD_SOURCE_TURN' | 'NOT_QUOTED' | 'UNKNOWN_TOOL'

export type ConversationToolResult =
  | { name: string; outcome: 'EXECUTED'; card: DictationWordCard }
  | { name: string; outcome: ConversationToolRejection }

type ToolExecution = { card: DictationWordCard } | { rejection: ConversationToolRejection }

interface ConversationTool {
  description: string
  execute(args: unknown, history: HistoryMessage[]): ToolExecution
}

function record(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null
  }
  return value as Record<string, unknown>
}

/** 中文列表项的边界：行首行尾、空白、中英文标点、引号括号、Markdown 强调符，以及紧跟的拼音字母。 */
const CHINESE_ITEM_BOUNDARY = `A-Za-z\u00C0-\u024F\\s,，、;；:：.。．!！?？"“”'‘’()（）【】\\[\\]《》<>/|*\`-`

function containsQuotedEntry(text: string, word: string): boolean {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  // 中文没有词界，只认列表里完整的一项：「平」不能冒充「平整」的摘录（2026-12-06 拍板整项匹配）
  if (/[\u4e00-\u9fff]/.test(word)) {
    return new RegExp(`(?<=^|[${CHINESE_ITEM_BOUNDARY}])${escaped}(?=$|[${CHINESE_ITEM_BOUNDARY}])`, 'u').test(text)
  }
  // 英文词不能靠截取词内片段蒙混过关，例如 apple 不能作为 pineapple 的摘录。
  return new RegExp(`(?<![A-Za-z0-9'’-])${escaped}(?![A-Za-z0-9'’-])`, 'u').test(text)
}

/** 词条数组本身的形状：非空、去过首尾空白、不重复；摘录是否属实另判。 */
function isWellFormedWordList(words: unknown): words is string[] {
  if (!Array.isArray(words) || words.length < 1 || words.length > 200) {
    return false
  }
  const seen = new Set<string>()
  for (const word of words) {
    if (typeof word !== 'string' || !word.trim() || word !== word.trim() || seen.has(word)) {
      return false
    }
    seen.add(word)
  }
  return true
}

function prepareDictation(args: unknown, history: HistoryMessage[]): ToolExecution {
  const fields = record(args)
  const index = fields?.sourceTurn
  const words = fields?.words
  if (typeof index !== 'number' || !Number.isInteger(index) || !isWellFormedWordList(words)) {
    return { rejection: 'INVALID_ARGS' }
  }
  const source = history[index]
  if (source?.role !== 'ASSISTANT') {
    return { rejection: 'BAD_SOURCE_TURN' }
  }
  if (!words.every((word) => containsQuotedEntry(source.text, word))) {
    return { rejection: 'NOT_QUOTED' }
  }
  return {
    card: {
      source: 'CONVERSATION',
      sectionId: 'words:',
      sourceLabel: `来自对话的 ${words.length} 个词`,
      kind: 'MIXED',
      words: words.map((word) => ({
        // 采用稳定快照键，让相同勾选复用未完成的任务；不假冒教辅词条 ID。
        entryId: `chat:${createHash('sha256').update(word).digest('hex')}`,
        word,
        meaning: '',
      })),
    },
  }
}

const tools = new Map<string, ConversationTool>([['prepare_dictation', {
  description: '根据上文已经列出的词准备听写确认卡。参数 {sourceTurn: 最近对话数组的下标, words: 按孩子指定的范围和顺序逐字摘录的词条数组}。不要重读图片、不要自行补词。',
  execute: prepareDictation,
}]])

export const conversationToolDescriptions = [...tools].map(([name, tool]) => `${name}: ${tool.description}`).join('\n')

/** 调用里的工具名：只认白名单里的名字，其余记成 UNKNOWN。 */
export function conversationToolNameOf(call: unknown): string {
  const name = record(call)?.name
  return typeof name === 'string' && tools.has(name) ? name : UNKNOWN_TOOL_NAME
}

export function executeConversationTool(call: unknown, history: HistoryMessage[]): ConversationToolResult {
  const fields = record(call)
  if (typeof fields?.name !== 'string') {
    return { name: UNKNOWN_TOOL_NAME, outcome: 'INVALID_ARGS' }
  }
  const tool = tools.get(fields.name)
  if (!tool) {
    return { name: UNKNOWN_TOOL_NAME, outcome: 'UNKNOWN_TOOL' }
  }
  const execution = tool.execute(fields.arguments, history)
  return 'card' in execution
    ? { name: fields.name, outcome: 'EXECUTED', card: execution.card }
    : { name: fields.name, outcome: execution.rejection }
}
