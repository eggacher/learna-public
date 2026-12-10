/**
 * 学情与周报接口客户端（S7 D 步）。
 *
 * 与 review-api 同一套约定：401 由 apiFetch 静默刷新重试，断网走 NetworkLostError，
 * 业务失败走 ApiError。周报还没生成时服务端返回 404 INSIGHT_REPORT_NOT_READY——
 * 那是「还没到生成时间」，不是错误，由调用方翻成空态。
 */
import type {
  ErrorInferenceClueResponse,
  KnowledgePointInsightList,
  ListWeeklyReportsResponse,
  MistakeSubject,
  WeeklyReportView,
  WeakPointSummaryResponse,
} from '@learna/contracts'
import { ApiError, apiFetch } from './api'

function base(childId: string): string {
  return `/api/v1/children/${encodeURIComponent(childId)}`
}

/** 最近错题分布文字摘要。 */
export function fetchWeakPointSummary(childId: string): Promise<WeakPointSummaryResponse> {
  return apiFetch(`${base(childId)}/insights/weak-point-summary`)
}

/**
 * AI 推断的错因线索（按大类 + 知识点两层）。
 * 单独取、单独降级：上游不可用时学情页其余区块照常显示，不因这一块失败整页报错。
 */
export function fetchInferredErrorClues(childId: string): Promise<ErrorInferenceClueResponse> {
  return apiFetch(`${base(childId)}/insights/inferred-error-clues`)
}

/** 学情投影：服务端已按分档规则裁剪，前端不重算、不补占位百分比。 */
export function fetchKnowledgePoints(
  childId: string,
  subject?: MistakeSubject,
): Promise<KnowledgePointInsightList> {
  const query = subject ? `?subject=${encodeURIComponent(subject)}` : ''
  return apiFetch<KnowledgePointInsightList>(`${base(childId)}/insights/knowledge-points${query}`)
}

/**
 * 最近一份周报。404（INSIGHT_REPORT_NOT_READY）返回 null 而不是抛错：
 * 「还没生成」是正常状态，页面应当显示空态而不是失败重试。
 */
export async function fetchLatestReport(childId: string): Promise<WeeklyReportView | null> {
  try {
    return await apiFetch<WeeklyReportView>(`${base(childId)}/weekly-reports/latest`)
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null
    throw error
  }
}

/** 历史周报（新到旧，游标分页）。 */
export function fetchReports(
  childId: string,
  cursor?: string,
  limit = 10,
): Promise<ListWeeklyReportsResponse> {
  const query = new URLSearchParams({ limit: String(limit) })
  if (cursor) query.set('cursor', cursor)
  return apiFetch<ListWeeklyReportsResponse>(`${base(childId)}/weekly-reports?${query.toString()}`)
}
