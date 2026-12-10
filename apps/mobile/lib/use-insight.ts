/**
 * 学情与周报的前端读取状态（S7 D 步）。
 *
 * 三条纪律，与 use-review / use-mistakes 同源：
 * ① 一律以服务端为准：分档、正确率、样本数都不在本地推算，前端只负责展示与解释；
 * ② 换孩子时整体复位并丢弃迟到响应，绝不把上一个孩子的学情显示给下一个；
 * ③ 「没有数据」与「没读到」严格分开：前者是 ready/empty，后者是 failed，界面文案不同。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { KnowledgePointInsightList, WeeklyReportView } from '@learna/contracts'
import { describeApiError } from './api'
import { fetchKnowledgePoints, fetchLatestReport } from './insight-api'

export type LoadPhase = 'idle' | 'loading' | 'ready' | 'failed'
/** 周报多一个 empty：还没到生成时间与读失败是两件事，界面必须长得不一样。 */
export type ReportPhase = 'idle' | 'loading' | 'ready' | 'empty' | 'failed'

export interface KnowledgePointState {
  phase: LoadPhase
  data: KnowledgePointInsightList | null
  error: string
  /** 稳定引用：可以安全放进 useFocusEffect 依赖，不会自激重取 */
  refresh: () => void
}

/** 学情投影：只读，不本地重算分档。没有孩子档案时不发请求。 */
export function useKnowledgePoints(childId: string): KnowledgePointState {
  const [state, setState] = useState<Pick<KnowledgePointState, 'phase' | 'data' | 'error'>>({
    phase: 'idle',
    data: null,
    error: '',
  })
  // 迟到响应保护：换孩子后旧请求结果必须丢弃
  const scopeRef = useRef(0)
  const [reloadToken, setReloadToken] = useState(0)
  const refresh = useCallback(() => setReloadToken((token) => token + 1), [])

  useEffect(() => {
    if (!childId) {
      setState({ phase: 'idle', data: null, error: '' })
      return
    }
    const scope = (scopeRef.current += 1)
    setState((previous) => ({ ...previous, phase: previous.data ? 'ready' : 'loading', error: '' }))

    fetchKnowledgePoints(childId)
      .then((data) => {
        if (scopeRef.current !== scope) return
        setState({ phase: 'ready', data, error: '' })
      })
      .catch((error: unknown) => {
        if (scopeRef.current !== scope) return
        setState({ phase: 'failed', data: null, error: describeApiError(error) })
      })
  }, [childId, reloadToken])

  return { ...state, refresh }
}

export interface WeeklyReportState {
  phase: ReportPhase
  report: WeeklyReportView | null
  error: string
  refresh: () => void
}

/** 最近一份周报：404 是「还没生成」→ empty，其余失败才是 failed。 */
export function useLatestReport(childId: string): WeeklyReportState {
  const [state, setState] = useState<Pick<WeeklyReportState, 'phase' | 'report' | 'error'>>({
    phase: 'idle',
    report: null,
    error: '',
  })
  const scopeRef = useRef(0)
  const [reloadToken, setReloadToken] = useState(0)
  const refresh = useCallback(() => setReloadToken((token) => token + 1), [])

  useEffect(() => {
    if (!childId) {
      setState({ phase: 'idle', report: null, error: '' })
      return
    }
    const scope = (scopeRef.current += 1)
    setState((previous) => ({
      ...previous,
      phase: previous.report ? 'ready' : 'loading',
      error: '',
    }))

    fetchLatestReport(childId)
      .then((report) => {
        if (scopeRef.current !== scope) return
        // 服务端说「还没有」：空态，不是错误
        if (!report) {
          setState({ phase: 'empty', report: null, error: '' })
          return
        }
        setState({ phase: 'ready', report, error: '' })
      })
      .catch((error: unknown) => {
        if (scopeRef.current !== scope) return
        setState({ phase: 'failed', report: null, error: describeApiError(error) })
      })
  }, [childId, reloadToken])

  return { ...state, refresh }
}
