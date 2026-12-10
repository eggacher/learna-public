/**
 * 批改流程状态机：采集 → 上传 → 处理中（轮询真实状态）→ 报告；
 * 旧版待确认报告自动重新排队，不要求家长先核对题框。
 *
 * 两条纪律：
 * ① 切档案时把上一份结果整体清空并用版本号丢弃迟到响应，绝不把 A 孩子的报告显示给 B；
 * ② 只有拿到服务端终态才算完成，断网/超时都停在「处理中」并给重试入口，不做本地假成功。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { GradingReportStatus, GradingReportView, GradingSubject } from '@learna/contracts'
import { ApiError, NetworkLostError } from './api'
import {
  createGradingReport,
  fetchGradingReport,
  listGradingReports,
  retryGradingReport,
  uploadGradingImage,
} from './grading-api'

export type GradingPhase = 'idle' | 'uploading' | 'processing' | 'done' | 'failed'

/** 长报告超过提示阈值后降低轮询频率，仍持续等待真实终态。 */
const POLL_INTERVAL_MS = 1500
const POLL_SLOW_INTERVAL_MS = 10_000
const POLL_SLOW_AFTER_MS = 90_000

const FAILURE_TEXT: Record<string, string> = {
  IMAGE_UNREADABLE: '这张图看不清，换一张光线更好的照片试试。',
  IMAGE_ORIENTATION_UNCERTAIN: '这张图的方向没认出来，把作业纸摆正、镜头正对再拍一次。',
  CORRECTION_FAILED: '图片处理失败了，重新拍一张会更快。',
  PAPER_CUT_FAILED: '没能在这张图上分出题目，确认整页都在画面里再拍一次。',
  MODEL_OUTPUT_INVALID: '模型这次没给出可用的结果，稍后重试。',
  MODEL_TIMEOUT: '模型响应太慢，稍后重试。',
  MODEL_UNAVAILABLE: '模型服务暂时不可用，稍后重试。',
  INTERNAL_ERROR: '服务出了点问题，稍后重试。',
}

export function describeFailure(code: string | null): string {
  return (code && FAILURE_TEXT[code]) || '这次没批改成功，稍后重试。'
}

export interface GradingHistoryItem {
  reportId: string
  /** 模型识别的学科；识别完成前为 null。 */
  subject: GradingSubject | null
  status: GradingReportStatus
  createdAt: string
  frameCount: number
  wrongCount: number
  undeterminedCount: number
  thumbnailUrl: string
}

export function useGrading(childId: string) {
  const [phase, setPhase] = useState<GradingPhase>('idle')
  const [report, setReport] = useState<GradingReportView | null>(null)
  const [error, setError] = useState('')
  const [history, setHistory] = useState<GradingHistoryItem[]>([])
  const [cursor, setCursor] = useState<string | null>(null)
  const [historyLoading, setHistoryLoading] = useState(false)
  // 版本号：切档案即自增，迟到的响应一律丢弃。
  const version = useRef(0)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const timing = useRef<{ correlationId: string; startedAt: number; reportId?: string } | null>(null)

  const stopPolling = useCallback(() => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    if (timing.current) {
      console.log('[grading-client-timing]', JSON.stringify({
        ...timing.current, stage: 'total', outcome: 'interrupted',
        elapsedMs: Math.round(performance.now() - timing.current.startedAt),
        startedAt: undefined,
      }))
      timing.current = null
    }
  }, [])

  useEffect(() => {
    version.current += 1
    stopPolling()
    setPhase('idle')
    setReport(null)
    setError('')
    setHistory([])
    setCursor(null)
  }, [childId, stopPolling])

  useEffect(() => stopPolling, [stopPolling])

  const loadHistory = useCallback(
    async (next?: string | null) => {
      if (!childId) return
      const at = version.current
      setHistoryLoading(true)
      try {
        const page = await listGradingReports(childId, next ?? null)
        if (at !== version.current) return
        setHistory((current) => (next ? [...current, ...page.items] : page.items))
        setCursor(page.nextCursor)
      } catch (cause) {
        if (at === version.current) setError(messageOf(cause))
      } finally {
        if (at === version.current) setHistoryLoading(false)
      }
    },
    [childId],
  )

  const poll = useCallback(
    async (reportId: string, startedAt: number) => {
      const at = version.current
      try {
        const view = await fetchGradingReport(childId, reportId)
        if (at !== version.current) return
        setReport(view)
        if (view.status === 'PROCESSING') {
          const isSlow = Date.now() - startedAt > POLL_SLOW_AFTER_MS
          if (isSlow) {
            setPhase('processing')
            setError('还在处理，可以稍后回到检查页查看。')
          }
          timer.current = setTimeout(() => void poll(reportId, startedAt),
            isSlow ? POLL_SLOW_INTERVAL_MS : POLL_INTERVAL_MS)
          return
        }
        if (view.status === 'PENDING_CONFIRM') {
          // 旧版待确认报告重新排队，不再把题框核对作为批改前置步骤。
          await retryGradingReport(childId, reportId)
          if (at !== version.current) return
          setPhase('processing')
          timer.current = setTimeout(() => void poll(reportId, Date.now()), POLL_INTERVAL_MS)
          return
        }
        if (timing.current?.reportId === reportId) {
          console.log('[grading-client-timing]', JSON.stringify({
            correlationId: timing.current.correlationId, reportId, stage: 'total',
            outcome: view.status, elapsedMs: Math.round(performance.now() - timing.current.startedAt),
          }))
          timing.current = null
        }
        setPhase(view.status === 'COMPLETED' ? 'done' : 'failed')
        setError(view.status === 'FAILED' ? describeFailure(view.failureCode) : '')
        void loadHistory()
      } catch (cause) {
        if (at === version.current) {
          setError(messageOf(cause))
          // 断网时保持处理中，网络恢复后可重试，不判失败。
          setPhase(cause instanceof NetworkLostError ? 'processing' : 'failed')
        }
      }
    },
    [childId, loadHistory],
  )

  /** 一张图走完：上传 → 建报告（幂等键）→ 轮询。 */
  const submit = useCallback(
    async (input: { uri: string; taskId?: string | null }) => {
      if (!childId) return
      const at = version.current
      setError('')
      setReport(null)
      setPhase('uploading')
      const correlationId = `${Date.now()}-${Math.random().toString(36).slice(2)}`
      const startedAt = performance.now()
      timing.current = { correlationId, startedAt }
      let stage = 'upload'
      let stageStartedAt = startedAt
      try {
        const image = await uploadGradingImage(childId, input.uri)
        console.log('[grading-client-timing]', JSON.stringify({
          correlationId, imageId: image.imageId, stage, outcome: 'completed',
          elapsedMs: Math.round(performance.now() - stageStartedAt),
        }))
        if (at !== version.current) return
        stage = 'create-report'
        stageStartedAt = performance.now()
        // 幂等键覆盖「上传+建单」这一步的重试，避免一次重试变两份报告。
        const key = `${image.imageId}:${Date.now()}`
        const created = await createGradingReport(
          childId,
          // 不传学科：由模型识别后回填报告。
          { imageId: image.imageId, taskId: input.taskId ?? null },
          key,
        )
        console.log('[grading-client-timing]', JSON.stringify({
          correlationId, imageId: image.imageId, reportId: created.reportId, stage, outcome: 'completed',
          elapsedMs: Math.round(performance.now() - stageStartedAt),
        }))
        if (at !== version.current) return
        if (timing.current?.correlationId === correlationId) {
          timing.current.reportId = created.reportId
        }
        setPhase('processing')
        await poll(created.reportId, Date.now())
      } catch (cause) {
        console.log('[grading-client-timing]', JSON.stringify({
          correlationId, stage, outcome: 'failed', elapsedMs: Math.round(performance.now() - stageStartedAt),
        }))
        if (timing.current?.correlationId === correlationId) {
          console.log('[grading-client-timing]', JSON.stringify({
            correlationId, stage: 'total', outcome: 'failed', elapsedMs: Math.round(performance.now() - startedAt),
          }))
          timing.current = null
        }
        if (at === version.current) {
          setError(messageOf(cause))
          setPhase('failed')
        }
      }
    },
    [childId, poll],
  )

  const openReport = useCallback(
    async (reportId: string) => {
      const at = version.current
      setError('')
      setPhase('processing')
      try {
        const view = await fetchGradingReport(childId, reportId)
        if (at !== version.current) return
        setReport(view)
        if (view.status === 'PROCESSING') await poll(reportId, Date.now())
        else if (view.status === 'PENDING_CONFIRM') {
          await retryGradingReport(childId, reportId)
          if (at !== version.current) return
          await poll(reportId, Date.now())
        }
        else {
          setPhase(view.status === 'COMPLETED' ? 'done' : 'failed')
          if (view.status === 'FAILED') setError(describeFailure(view.failureCode))
        }
      } catch (cause) {
        if (at === version.current) {
          setError(messageOf(cause))
          setPhase('failed')
        }
      }
    },
    [childId, poll],
  )

  /** 调框或申诉后重新拉一次报告（服务端会推进版本号与状态）。 */
  const reload = useCallback(async () => {
    if (!report) return
    const at = version.current
    try {
      const view = await fetchGradingReport(childId, report.reportId)
      if (at !== version.current) return
      setReport(view)
      if (view.status === 'PROCESSING') {
        setPhase('processing')
        await poll(view.reportId, Date.now())
      } else if (view.status === 'PENDING_CONFIRM') {
        await retryGradingReport(childId, view.reportId)
        if (at !== version.current) return
        setPhase('processing')
        await poll(view.reportId, Date.now())
      } else {
        setPhase(view.status === 'COMPLETED' ? 'done' : 'failed')
      }
    } catch (cause) {
      if (at === version.current) setError(messageOf(cause))
    }
  }, [childId, poll, report])

  /** 对已建单的失败报告重试，不重新上传图片。 */
  const retry = useCallback(async () => {
    if (!report) return
    const at = version.current
    setError('')
    setPhase('processing')
    try {
      await retryGradingReport(childId, report.reportId)
      if (at !== version.current) return
      await poll(report.reportId, Date.now())
    } catch (cause) {
      if (at === version.current) {
        setError(messageOf(cause))
        setPhase('failed')
      }
    }
  }, [childId, poll, report])

  const reset = useCallback(() => {
    // 返回时让尚未完成的轮询响应失效，避免它重新启动定时器或覆盖新报告。
    version.current += 1
    stopPolling()
    setPhase('idle')
    setReport(null)
    setError('')
  }, [stopPolling])

  return {
    phase,
    report,
    error,
    history,
    historyLoading,
    hasMore: Boolean(cursor),
    loadHistory,
    loadMore: () => loadHistory(cursor),
    submit,
    openReport,
    reload,
    retry,
    reset,
  }
}

function messageOf(cause: unknown): string {
  if (cause instanceof NetworkLostError) return '网络丢失了，恢复后再试。'
  if (cause instanceof ApiError) {
    // 服务端给了英文原文，但对家长没意义，换成能照着做的说法。
    if (cause.status === 413) return '照片太大了，换一张或稍后再试。'
    return cause.problem.detail ?? cause.problem.title
  }
  return '出了点问题，稍后重试。'
}
