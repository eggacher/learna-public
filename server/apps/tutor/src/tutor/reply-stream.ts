/** 向已授权会话推送持久化的回复快照，断线后可从同一消息重新订阅。 */
import type { Response } from 'express'
import { logger } from '@server/log'
import type { ListTutorMessagesResponse } from '@learna/contracts'

export async function streamReplySnapshots(
  response: Response,
  loadPage: () => Promise<ListTutorMessagesResponse>,
  first: ListTutorMessagesResponse,
): Promise<void> {
  response.setHeader('Content-Type', 'text/event-stream; charset=utf-8')
  response.setHeader('Cache-Control', 'no-cache, no-transform')
  response.setHeader('X-Accel-Buffering', 'no')
  response.flushHeaders()
  let closed = false
  response.on('close', () => { closed = true })
  let page = first
  let previous = ''
  try {
    while (!closed) {
      const child = [...page.items].reverse().find(item => item.role === 'CHILD')
      const snapshot = JSON.stringify({ messageId: child?.messageId ?? null, partial: child?.replyPartial ?? null, replyStatus: page.replyStatus })
      if (snapshot !== previous) {
        response.write(`data: ${snapshot}\n\n`)
        previous = snapshot
      }
      if (page.replyStatus !== 'PROCESSING') break
      await new Promise(resolve => setTimeout(resolve, 500))
      if (!closed) page = await loadPage()
    }
  } catch (error) {
    logger.warn('[tutor] 回复流查询失败', error)
  } finally {
    response.end()
  }
}
