/**
 * 报表数据客户端：四个 internal 端点走 vite 代理（令牌在代理层注入）。
 * 失败一律透出「服务不可达」而不是显示 0——不把故障谎报成正常数据。
 */

export interface EvalRun {
  id: string
  layer: string
  metrics: Record<string, number | string>
  goldenSetVersion: string | null
  createdAt: string
}

export interface OnlineStats {
  confirmedTotal: number
  draftEditedTotal: number
  draftEditedRatio: number | null
  recent: { confirmedTotal: number; draftEditedTotal: number; draftEditedRatio: number | null }
}

export interface DictationStats {
  total: number
  done: number
  completionRatio: number | null
  recent: { total: number; done: number; completionRatio: number | null }
}

export interface DictationCards {
  cardsShown: number
  recentCardsShown: number
}

/** 比例：分母为 0 时 ratio 为 null（暂无数据），不是 0。 */
export interface QualityRate {
  numerator: number
  denominator: number
  ratio: number | null
}

/** 解惑质量代理指标（S32）的一个时间窗，口径在 tutor 服务端定义。 */
export interface TutorQualityWindow {
  explanationFailure: QualityRate
  clarification: QualityRate
  replyFailure: QualityRate
  toolExecution: QualityRate
  toolOutcomes: Record<string, number>
  tracedReplies: number
}

export interface TutorQuality {
  total: TutorQualityWindow
  recent: TutorQualityWindow
}

async function fetchJson<T>(path: string): Promise<T> {
  const response = await fetch(path)
  if (!response.ok) throw new Error(`${path} → ${response.status}`)
  return (await response.json()) as T
}

export function fetchEvalRuns(layer: string) {
  return fetchJson<{ runs: EvalRun[] }>(`/material/internal/eval-runs?layer=${layer}&limit=20`)
}

export function fetchOnlineStats() {
  return fetchJson<OnlineStats>('/material/internal/online-stats')
}

export function fetchDictationStats() {
  return fetchJson<DictationStats>('/task/internal/dictation-stats')
}

export function fetchDictationCards() {
  return fetchJson<DictationCards>('/tutor/internal/dictation-cards')
}

export function fetchTutorQuality() {
  return fetchJson<TutorQuality>('/tutor/internal/tutor-quality')
}
