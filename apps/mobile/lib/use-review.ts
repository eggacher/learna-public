/**
 * 复习前端状态机（S6 D 步）。
 *
 * 三条纪律，与 S5 的 use-mistakes 同源：
 * ① 一律以服务端为准：标准答案不下发，本地绝不判对错；生成与判定都靠轮询推进；
 * ② 换孩子或换题时整体复位并丢弃迟到响应，绝不把上一题的判定显示给下一题；
 * ③ 幂等键整局不变：出题失败重试、判不了重交都复用同一把键，避免多出一条调度记录。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReviewAttemptView, ReviewHintView, TodayReviewView } from '@learna/contracts'
import { NetworkLostError, describeApiError } from './api'
import {
  createReviewAttempt,
  createReviewPractice,
  fetchReviewAttempt,
  fetchTodayReview,
  requestReviewHint,
  submitReviewAnswer,
  uploadReviewImage,
} from './review-api'

const POLL_INTERVAL_MS = 1200
/** 出题要过一次模型，给足 2 分钟；超时只提示重试，不谎称失败已定。 */
const POLL_DEADLINE_MS = 120_000

export type LoadPhase = 'idle' | 'loading' | 'ready' | 'failed'

/** 一局作答的生命周期。generating 与 judging 都是「等服务端」，界面文案不同。 */
export type ReviewPhase = 'creating' | 'generating' | 'ready' | 'submitting' | 'judged' | 'failed'

export interface TodayReviewState {
  phase: LoadPhase
  view: TodayReviewView | null
  error: string
  /** 稳定引用：页面可以安全放进 useFocusEffect 依赖，不会自激重取 */
  refresh: () => void
}

/** 今日复习计划：只读，不自算进度。 */
export function useTodayReview(childId: string): TodayReviewState {
  const [state, setState] = useState<Pick<TodayReviewState, 'phase' | 'view' | 'error'>>({
    phase: 'idle',
    view: null,
    error: '',
  })
  // 迟到响应保护：换孩子后旧请求结果必须丢弃
  const scopeRef = useRef(0)
  const [reloadToken, setReloadToken] = useState(0)
  const refresh = useCallback(() => setReloadToken((n) => n + 1), [])

  useEffect(() => {
    const scope = ++scopeRef.current
    if (!childId) {
      setState({ phase: 'idle', view: null, error: '' })
      return
    }
    let cancelled = false
    const run = async () => {
      // 已有数据时保留旧内容只换 error，避免切回页面时闪一下空态
      setState((previous) => ({ phase: previous.view ? 'ready' : 'loading', view: previous.view, error: '' }))
      try {
        const view = await fetchTodayReview(childId)
        if (cancelled || scopeRef.current !== scope) return
        setState({ phase: 'ready', view, error: '' })
      } catch (error) {
        if (cancelled || scopeRef.current !== scope) return
        setState({ phase: 'failed', view: null, error: describeApiError(error) })
      }
    }
    void run()
    return () => {
      cancelled = true
    }
  }, [childId, reloadToken])

  return { ...state, refresh }
}

/** 作答来源：调度项（今日计划）或已存在的练习（举一反三）。 */
export type ReviewSource =
  | { kind: 'schedule'; scheduleId: string }
  | { kind: 'practice'; mistakeId: string }

export interface ReviewSession {
  phase: ReviewPhase
  attempt: ReviewAttemptView | null
  error: string
  hint: string | null
  hintUsed: boolean
  askingHint: boolean
  submitting: boolean
  /** 请求提示：看过就记 hintUsed，这次不计入正确率（AC-062） */
  askHint: () => Promise<void>
  submitText: (text: string) => Promise<void>
  submitPhoto: (uri: string) => Promise<void>
  /** 出题失败或判不了之后重来一局（换新幂等键，重新出题） */
  restart: () => void
}

function newKey(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * 一局作答：创建 → 等出题 → 就绪 → 提交 → 等判定 → 结果。
 * 幂等键在「一局」内固定，restart 才换新的。
 */
export function useReviewAttempt(childId: string, source: ReviewSource | null): ReviewSession {
  const [phase, setPhase] = useState<ReviewPhase>('creating')
  const [attempt, setAttempt] = useState<ReviewAttemptView | null>(null)
  const [error, setError] = useState('')
  const [hint, setHint] = useState<string | null>(null)
  const [hintUsed, setHintUsed] = useState(false)
  const [askingHint, setAskingHint] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [round, setRound] = useState(0)

  const scopeRef = useRef(0)
  const submissionScopeRef = useRef(0)
  const attemptIdRef = useRef<string | null>(null)
  const createKeyRef = useRef('')
  const submitKeyRef = useRef('')

  const restart = useCallback(() => {
    createKeyRef.current = newKey('review-create')
    submitKeyRef.current = newKey('review-submit')
    attemptIdRef.current = null
    setAttempt(null)
    setHint(null)
    setHintUsed(false)
    setError('')
    setPhase('creating')
    setRound((n) => n + 1)
  }, [])

  const sourceKey = source
    ? source.kind === 'schedule'
      ? `schedule:${source.scheduleId}`
      : `practice:${source.mistakeId}`
    : ''

  useEffect(() => {
    const scope = ++scopeRef.current
    submissionScopeRef.current = scope
    if (!childId || !source) {
      return
    }

    // 换题先复位，避免旧题的判定/讲解停留在屏幕上
    attemptIdRef.current = null
    createKeyRef.current = newKey('review-create')
    submitKeyRef.current = newKey('review-submit')
    setAttempt(null)
    setHint(null)
    setHintUsed(false)
    setError('')
    setPhase('creating')

    const poll = async (attemptId: string, mode: 'generate' | 'judge') => {
      const deadline = Date.now() + POLL_DEADLINE_MS
      while (Date.now() < deadline) {
        if (scopeRef.current !== scope) return
        const view = await fetchReviewAttempt(childId, attemptId)
        if (scopeRef.current !== scope) return
        setAttempt(view)
        if (mode === 'generate') {
          if (view.status === 'READY') {
            setPhase('ready')
            return
          }
          if (view.status === 'GENERATION_FAILED') {
            if (view.errorCode === 'REVIEW_DIAGRAM_PENDING') {
              setError('题图还在准备中，请稍后再试。')
            } else if (view.errorCode === 'REVIEW_DIAGRAM_UNSUPPORTED') {
              setError('这道题暂时出不了同款新题，可以先问问小书童。')
            } else {
              setError('这次没出成题，重来一次就好。')
            }
            setPhase('failed')
            return
          }
        } else if (view.status === 'JUDGED' || view.status === 'INVALIDATED') {
          setPhase('judged')
          return
        }
        await sleep(POLL_INTERVAL_MS)
      }
      if (scopeRef.current !== scope) return
      setError(mode === 'generate' ? '出题比平时久，稍后再试。' : '判定比平时久，稍后再试。')
      setPhase('failed')
    }

    const start = async () => {
      try {
        if (source.kind === 'schedule') {
          const created = await createReviewAttempt(childId, source.scheduleId, createKeyRef.current)
          if (scopeRef.current !== scope) return
          attemptIdRef.current = created.attemptId
          setPhase('generating')
          await poll(created.attemptId, 'generate')
          return
        }
        const created = await createReviewPractice(childId, source.mistakeId, createKeyRef.current)
        if (scopeRef.current !== scope) return
        attemptIdRef.current = created.practiceId
        setPhase('generating')
        await poll(created.practiceId, 'generate')
      } catch (error) {
        if (scopeRef.current !== scope) return
        setError(describeApiError(error))
        setPhase('failed')
      }
    }
    void start()
  }, [childId, sourceKey, round])

  const askHint = useCallback(async () => {
    const attemptId = attemptIdRef.current
    if (!attemptId || askingHint) return
    setAskingHint(true)
    try {
      const view: ReviewHintView = await requestReviewHint(childId, attemptId)
      setHint(view.hint)
      setHintUsed(view.hintUsed)
    } catch (error) {
      setError(describeApiError(error))
    } finally {
      setAskingHint(false)
    }
  }, [askingHint, childId])

  /** 提交后统一收口：同步可判直接进结果页，异步则轮询到判定完成。 */
  const finish = useCallback(
    async (send: () => Promise<{ status: string; result: string | null }>) => {
      const attemptId = attemptIdRef.current
      if (!attemptId || submitting) return
      const scope = submissionScopeRef.current
      setSubmitting(true)
      setError('')
      setPhase('submitting')
      try {
        await send()
        if (scopeRef.current !== scope) return
        const view = await fetchReviewAttempt(childId, attemptId)
        if (scopeRef.current !== scope) return
        setAttempt(view)
        if (view.status === 'JUDGED' || view.status === 'INVALIDATED') {
          setPhase('judged')
          return
        }
        // 判定还在跑：继续轮询同一个 attempt
        const deadline = Date.now() + POLL_DEADLINE_MS
        while (Date.now() < deadline) {
          await sleep(POLL_INTERVAL_MS)
          if (scopeRef.current !== scope) return
          const next = await fetchReviewAttempt(childId, attemptId)
          if (scopeRef.current !== scope) return
          setAttempt(next)
          if (next.status === 'JUDGED' || next.status === 'INVALIDATED') {
            setPhase('judged')
            return
          }
        }
        setError('判定比平时久，稍后再试。')
        setPhase('failed')
      } catch (error) {
        if (scopeRef.current !== scope) return
        setError(describeApiError(error))
        setPhase('ready')
      } finally {
        setSubmitting(false)
      }
    },
    [childId, submitting],
  )

  const submitText = useCallback(
    async (text: string) => {
      const attemptId = attemptIdRef.current
      if (!attemptId) return
      await finish(() => submitReviewAnswer(childId, attemptId, { text }, submitKeyRef.current))
    },
    [childId, finish],
  )

  const submitPhoto = useCallback(
    async (uri: string) => {
      const attemptId = attemptIdRef.current
      if (!attemptId) return
      await finish(async () => {
        // 先传图拿 imageId：上传失败时不清空孩子已写的内容（本页是拍照，无文字可清）
        const { imageId } = await uploadReviewImage(childId, uri)
        return submitReviewAnswer(childId, attemptId, { imageId }, submitKeyRef.current)
      })
    },
    [childId, finish],
  )

  return {
    phase,
    attempt,
    error,
    hint,
    hintUsed,
    askingHint,
    submitting,
    askHint,
    submitText,
    submitPhoto,
    restart,
  }
}

/** 断网提示与其他页面同源：把 NetworkLostError 翻成一句人话。 */
export function describeReviewError(error: unknown): string {
  return error instanceof NetworkLostError ? '网络断了，等会儿再试。' : describeApiError(error)
}
