/**
 * 推送收件人解析（D1 内部只读查询）：按 childId 问 account 要账号与昵称。
 * 查不到/查不通时**不能猜**——猜错账号会把别人的孩子推给陌生人，
 * 所以这里抛错，让事件消费失败并等待重投，而不是写一条收件人不明的 outbox。
 */
import type { NotifyTargetResponse } from '@learna/contracts'

export class NotifyTargetUnavailableError extends Error {
  constructor(readonly reason: string) {
    super(`NOTIFY_TARGET_UNAVAILABLE: ${reason}`)
  }
}

export interface NotifyTargetClient {
  resolve(childId: string): Promise<NotifyTargetResponse>
}

const TIMEOUT_MS = 8_000

export function createNotifyTargetClient(
  baseUrl = process.env.ACCOUNT_URL ?? 'http://localhost:3001',
  internalToken = process.env.INTERNAL_TOKEN ?? 'dev-internal-change-me',
): NotifyTargetClient {
  return {
    async resolve(childId) {
      let response: Response
      try {
        response = await fetch(
          `${baseUrl.replace(/\/$/, '')}/internal/children/${encodeURIComponent(childId)}/notification-target`,
          {
            headers: { 'x-internal-token': internalToken },
            signal: AbortSignal.timeout(TIMEOUT_MS),
          },
        )
      } catch {
        throw new NotifyTargetUnavailableError('REQUEST_FAILED')
      }
      if (!response.ok) {
        throw new NotifyTargetUnavailableError(`HTTP_${response.status}`)
      }
      try {
        return (await response.json()) as NotifyTargetResponse
      } catch {
        throw new NotifyTargetUnavailableError('BAD_RESPONSE')
      }
    },
  }
}
