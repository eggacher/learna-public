/**
 * 听写类型的中文量词（S14 口径统一）：App 卡片文案、fake/LLM 生成话术共用同一套说法，
 * 避免「候选卡说 15 个单词、进去却是 35 项混排」这类口径漂移。
 * 改这里时同步 apps/mobile/components/ChatScreen.tsx 的 dictationKindUnit（App 侧独立实现，注释互指）。
 */
import type { MaterialEntryKind } from '@learna/contracts'

export function dictationKindUnit(kind: MaterialEntryKind | 'MIXED' | undefined): string {
  if (kind === 'WORD') return '个单词'
  if (kind === 'PHRASE') return '个词组'
  if (kind === 'SENTENCE') return '个句子'
  return '项可听写内容'
}
