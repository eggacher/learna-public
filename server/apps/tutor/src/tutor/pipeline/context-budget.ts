/**
 * 历史窗口预算（拍板 #14）：本轮消息 > 当前题目与任务快照 > 最近 N 轮原文 > 检索/学情片段。
 * 这里只负责「最近 N 轮原文」这一段：从最新往回装，装不下就停。
 * 窗口外的旧轮应由会话摘要承担（rollingSummary），不在这里做压缩——
 * 压缩要有模型参与，属于 B 步之后的能力，失败还得硬截断不能卡回应。
 */
export const HISTORY_MAX_MESSAGES = 24
export const HISTORY_MAX_CHARS = 4_000

export interface HistoryMessage {
  role: 'CHILD' | 'ASSISTANT'
  text: string
  stillStuck: boolean
}

/**
 * 返回按时间正序、且不超预算的历史。
 * 本轮消息（最后一条）一定保留：孩子刚说的话如果在提示词里被裁掉，回应必然答非所问。
 */
export function budgetHistory(
  messages: HistoryMessage[],
  maxMessages = HISTORY_MAX_MESSAGES,
  maxChars = HISTORY_MAX_CHARS,
): HistoryMessage[] {
  if (messages.length === 0) return []

  // 本轮消息先占位：它多大都要在（孩子刚说的话被裁掉，回应必然答非所问）
  const newest = messages[messages.length - 1]!
  const selected: HistoryMessage[] = [newest]
  let chars = newest.text.length

  for (let index = messages.length - 2; index >= 0; index -= 1) {
    const message = messages[index]!
    if (selected.length >= maxMessages || chars + message.text.length > maxChars) break
    selected.push(message)
    chars += message.text.length
  }
  return selected.reverse()
}
