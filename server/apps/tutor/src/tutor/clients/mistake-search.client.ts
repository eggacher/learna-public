/**
 * S5 错题检索的 internal 客户端（拍板 #7：服务端走 internal 端点，比绕网关干净）。
 * 返回**原样**复用 `SearchMistakesResponse`：routes/rerank/degradedReasons 都要，
 * 否则小书童无法如实解释「找到了」还是「检索降级了」。
 */
import type { SearchMistakesResponse } from '@learna/contracts'

/** 检索不可用是「这次说不出来」，不是「没有错题」——由调用方决定如实提示。 */
export class MistakeSearchUnavailableError extends Error {
  constructor(readonly reason: string) {
    super(`MISTAKE_SEARCH_UNAVAILABLE: ${reason}`)
  }
}

export interface MistakeSearchClient {
  search(childId: string, query: string, limit: number): Promise<SearchMistakesResponse>
}

const TIMEOUT_MS = 8_000

export function createMistakeSearchClient(
  baseUrl = process.env.MISTAKE_INTERNAL_URL ?? process.env.MISTAKE_URL ?? 'http://localhost:3004',
  internalToken = process.env.INTERNAL_TOKEN ?? 'dev-internal-change-me',
): MistakeSearchClient {
  return {
    async search(childId, query, limit) {
      const url = `${baseUrl.replace(/\/$/, '')}/internal/children/${encodeURIComponent(childId)}/mistake-search?q=${encodeURIComponent(query)}&limit=${limit}`
      let response: Response
      try {
        response = await fetch(url, {
          headers: { 'x-internal-token': internalToken },
          signal: AbortSignal.timeout(TIMEOUT_MS),
        })
      } catch {
        // 不把底层错误原文带出去：可能含地址等内部信息
        throw new MistakeSearchUnavailableError('REQUEST_FAILED')
      }
      if (!response.ok) throw new MistakeSearchUnavailableError(`HTTP_${response.status}`)
      try {
        return (await response.json()) as SearchMistakesResponse
      } catch {
        throw new MistakeSearchUnavailableError('BAD_RESPONSE')
      }
    },
  }
}
