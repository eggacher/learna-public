/**
 * S13 教辅检索的 internal 客户端（拍板 #7 模式：服务端走 internal 端点）。
 * 返回**原样**复用 `MaterialSearchResponse`：routes/indexStatus/degradedReasons
 * 都要，否则小书童无法如实说「找到了资料」还是「资料库暂时打不开」。
 */
import type {
  DictationCandidatesResponse,
  DictationWordlistResponse,
  DictationWordsResponse,
  MaterialSearchResponse,
} from '@learna/contracts'

/** 检索不可用是「这次说不了」，不是「没资料」——由调用方决定如实提示。 */
export class MaterialSearchUnavailableError extends Error {
  constructor(readonly reason: string) {
    super(`MATERIAL_SEARCH_UNAVAILABLE: ${reason}`)
  }
}

export interface MaterialSearchClient {
  search(childId: string, query: string): Promise<MaterialSearchResponse>
  /** 听写候选：同名板块跨多份资料时全部列出，按确认时间倒序 */
  dictationCandidates(childId: string, section: string, kind?: string): Promise<DictationCandidatesResponse>
  /** 听写词表：全量词条不截断 */
  dictationWordlist(childId: string, sectionId: string, kind?: string): Promise<DictationWordlistResponse>
  /** 词条级听写检索（S26）：孩子点名要听的词，按词条精确 + 关键词匹配 */
  dictationWords(childId: string, query: string, kind?: string, limit?: number): Promise<DictationWordsResponse>
}

const TIMEOUT_MS = 8_000

export function createMaterialSearchClient(
  baseUrl = process.env.MATERIAL_INTERNAL_URL ?? process.env.MATERIAL_URL ?? 'http://localhost:3010',
  internalToken = process.env.INTERNAL_TOKEN ?? 'dev-internal-change-me',
): MaterialSearchClient {
  return {
    async search(childId, query) {
      const url = `${baseUrl.replace(/\/$/, '')}/internal/children/${encodeURIComponent(childId)}/material-search?q=${encodeURIComponent(query)}`
      return requestInternalJson<MaterialSearchResponse>(url, internalToken)
    },

    async dictationCandidates(childId, section, kind) {
      const params = new URLSearchParams({ section })
      if (kind) params.set('kind', kind)
      const url = `${baseUrl.replace(/\/$/, '')}/internal/children/${encodeURIComponent(childId)}/dictation-candidates?${params}`
      return requestInternalJson(url, internalToken)
    },

    async dictationWordlist(childId, sectionId, kind) {
      const params = new URLSearchParams()
      if (kind) params.set('kind', kind)
      const url = `${baseUrl.replace(/\/$/, '')}/internal/children/${encodeURIComponent(childId)}/dictation-wordlist/${encodeURIComponent(sectionId)}?${params}`
      return requestInternalJson(url, internalToken)
    },

    async dictationWords(childId, query, kind, limit) {
      const params = new URLSearchParams({ q: query })
      if (kind) params.set('kind', kind)
      if (limit !== undefined) params.set('limit', String(limit))
      const url = `${baseUrl.replace(/\/$/, '')}/internal/children/${encodeURIComponent(childId)}/dictation-words?${params}`
      return requestInternalJson(url, internalToken)
    },
  }
}

/** internal GET 的公共部分：超时/网络错/非 200/坏 JSON 全部折叠成不可用，不把内部错误原文带出去。 */
async function requestInternalJson<T>(url: string, internalToken: string): Promise<T> {
  let response: Response
  try {
    response = await fetch(url, {
      headers: { 'x-internal-token': internalToken },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch {
    throw new MaterialSearchUnavailableError('REQUEST_FAILED')
  }
  if (!response.ok) throw new MaterialSearchUnavailableError(`HTTP_${response.status}`)
  try {
    return (await response.json()) as T
  } catch {
    throw new MaterialSearchUnavailableError('BAD_RESPONSE')
  }
}
