/**
 * S7 学情投影的 internal 客户端（拍板 #8）：只拿有证据的薄弱点与「还需更多作答」的计数。
 * 证据边界由 S7 保证，这里不做二次推测，也不拿别的数据顶替。
 */
import type { TutorInsightProjectionResponse } from '@learna/contracts'

export class InsightUnavailableError extends Error {
  constructor(readonly reason: string) {
    super(`INSIGHT_UNAVAILABLE: ${reason}`)
  }
}

export interface InsightProjectionClient {
  projection(childId: string): Promise<TutorInsightProjectionResponse>
}

const TIMEOUT_MS = 8_000

export function createInsightProjectionClient(
  baseUrl = process.env.INSIGHT_INTERNAL_URL ?? process.env.INSIGHT_URL ?? 'http://localhost:3007',
  internalToken = process.env.INTERNAL_TOKEN ?? 'dev-internal-change-me',
): InsightProjectionClient {
  return {
    async projection(childId) {
      let response: Response
      try {
        response = await fetch(
          `${baseUrl.replace(/\/$/, '')}/internal/children/${encodeURIComponent(childId)}/insights/projection`,
          {
            headers: { 'x-internal-token': internalToken },
            signal: AbortSignal.timeout(TIMEOUT_MS),
          },
        )
      } catch {
        throw new InsightUnavailableError('REQUEST_FAILED')
      }
      if (!response.ok) throw new InsightUnavailableError(`HTTP_${response.status}`)
      try {
        return (await response.json()) as TutorInsightProjectionResponse
      } catch {
        throw new InsightUnavailableError('BAD_RESPONSE')
      }
    },
  }
}
