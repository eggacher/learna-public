/**
 * 错题本前端状态机（S5）。
 *
 * 三条纪律：
 * ① 一律以服务端为准：列表分页、收录逐题结果、索引状态都不本地推算成功；
 * ② 换孩子时整体清空并用版本号丢弃迟到响应，绝不把 A 孩子的错题显示给 B；
 * ③ 收录是「提交 → 轮询到每一项终态」两段式，202 之后不宣称成功。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  CreateMistakeCollectionRequest,
  MistakeCollectionItemRequest,
  MistakeCollectionItemView,
  MistakeCollectionView,
  MistakeDetailView,
  MistakeEntrySummary,
  MistakeSubject,
} from '@learna/contracts'
import { ApiError, NetworkLostError, describeApiError } from './api'
import {
  createMistakeCollection,
  fetchMistake,
  fetchMistakeCollection,
  listMistakes,
} from './mistake-api'

const POLL_INTERVAL_MS = 1200
const POLL_DEADLINE_MS = 60_000

export type LoadPhase = 'idle' | 'loading' | 'ready' | 'failed'

export interface MistakeListState {
  phase: LoadPhase
  items: MistakeEntrySummary[]
  nextCursor: string | null
  error: string
  /** 追加下一页时单独的 loading，避免整页骨架闪烁 */
  loadingMore: boolean
}

/** 列表 + 学科筛选 + 游标分页。 */
export function useMistakeList(childId: string) {
  const [state, setState] = useState<MistakeListState>({
    phase: 'idle',
    items: [],
    nextCursor: null,
    error: '',
    loadingMore: false,
  })
  const [subject, setSubject] = useState<MistakeSubject | null>(null)
  const [stateChildId, setStateChildId] = useState(childId)
  // 迟到响应保护：换孩子/换筛选后旧请求的结果必须丢弃
  const scopeRef = useRef(0)

  const load = useCallback(
    async (nextSubject: MistakeSubject | null) => {
      const scope = ++scopeRef.current
      setStateChildId(childId)
      if (!childId) {
        setState({ phase: 'idle', items: [], nextCursor: null, error: '', loadingMore: false })
        return
      }
      setState((prev) => ({ ...prev, phase: 'loading', error: '' }))
      try {
        const result = await listMistakes(childId, { subject: nextSubject, limit: 20 })
        if (scope !== scopeRef.current) return
        setState({
          phase: 'ready',
          items: result.items,
          nextCursor: result.nextCursor,
          error: '',
          loadingMore: false,
        })
      } catch (error) {
        if (scope !== scopeRef.current) return
        // 失败要如实显示，不能用空列表冒充「没有错题」
        setState({ phase: 'failed', items: [], nextCursor: null, error: describeApiError(error), loadingMore: false })
      }
    },
    [childId],
  )

  const loadMore = useCallback(async () => {
    if (!childId) return
    const cursor = state.nextCursor
    if (!cursor) return
    const scope = scopeRef.current
    setState((prev) => ({ ...prev, loadingMore: true }))
    try {
      const result = await listMistakes(childId, { subject, cursor, limit: 20 })
      if (scope !== scopeRef.current) return
      setState((prev) => ({
        ...prev,
        items: [...prev.items, ...result.items],
        nextCursor: result.nextCursor,
        loadingMore: false,
      }))
    } catch (error) {
      if (scope !== scopeRef.current) return
      setState((prev) => ({ ...prev, loadingMore: false, error: describeApiError(error) }))
    }
  }, [childId, state.nextCursor, subject])

  const changeSubject = useCallback(
    (next: MistakeSubject | null) => {
      setSubject(next)
      void load(next)
    },
    [load],
  )

  const refresh = useCallback(() => load(subject), [load, subject])

  useEffect(() => {
    setSubject(null)
    void load(null)
    // 孩子切换时立即废弃旧请求，不能让旧列表抢在新请求之前落屏。
    return () => { scopeRef.current += 1 }
    // 只在孩子变化时重载：筛选由 changeSubject 显式触发
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [childId])

  if (stateChildId !== childId) {
    return { phase: 'loading' as const, items: [], nextCursor: null, error: '', loadingMore: false, subject: null, changeSubject, refresh, loadMore }
  }
  return { ...state, subject, changeSubject, refresh, loadMore }
}

export type DetailPhase = 'loading' | 'ready' | 'failed' | 'expired'

/** 详情：图片地址是短时效签名链接，过期后单独给「刷新图片」，不整页报错。 */
export function useMistakeDetail(childId: string, mistakeId: string) {
  const scopeKey = `${childId}:${mistakeId}`
  const [state, setState] = useState<{
    scope: string
    phase: DetailPhase
    detail: MistakeDetailView | null
    error: string
  }>({ scope: scopeKey, phase: 'loading', detail: null, error: '' })
  const scopeRef = useRef(0)

  const load = useCallback(async () => {
    const requestScope = ++scopeRef.current
    if (!childId || !mistakeId) return
    setState({ scope: scopeKey, phase: 'loading', detail: null, error: '' })
    try {
      const detail = await fetchMistake(childId, mistakeId)
      if (requestScope !== scopeRef.current) return
      setState({ scope: scopeKey, phase: 'ready', detail, error: '' })
    } catch (apiError) {
      if (requestScope !== scopeRef.current) return
      if (apiError instanceof ApiError && apiError.problem.status === 404) {
        // 改判撤销后题目会被移出，这不是故障，是预期内的「已不在错题本」。
        setState({ scope: scopeKey, phase: 'expired', detail: null, error: '' })
        return
      }
      setState({ scope: scopeKey, phase: 'failed', detail: null, error: describeApiError(apiError) })
    }
  }, [childId, mistakeId, scopeKey])

  useEffect(() => {
    // 换题或换孩子时让旧请求立即失效；新请求异步开始，避免 effect 同步级联更新。
    let cancelled = false
    void Promise.resolve().then(() => {
      if (!cancelled) void load()
    })
    return () => {
      cancelled = true
      scopeRef.current += 1
    }
  }, [load])

  // 新参数首帧也不能展示旧题或旧孩子的数据。
  if (state.scope !== scopeKey) {
    return { phase: 'loading' as const, detail: null, error: '', reload: load }
  }
  return { phase: state.phase, detail: state.detail, error: state.error, reload: load }
}

export type CollectPhase = 'idle' | 'submitting' | 'processing' | 'done' | 'failed'

export interface CollectState {
  phase: CollectPhase
  error: string
  items: MistakeCollectionItemView[]
  /** 服务端整体状态；PROCESSING 时逐题结果还在变 */
  status: MistakeCollectionView['status'] | null
  collectionId: string | null
}

const EMPTY_COLLECT: CollectState = {
  phase: 'idle',
  error: '',
  items: [],
  status: null,
  collectionId: null,
}

/**
 * 收录操作：提交后轮询到每一项都有终态。
 *
 * 幂等键由本 hook 在每次「新提交」时生成并复用给重试：断网重试不会产生第二份收录。
 */
export function useCollect(childId: string) {
  const [state, setState] = useState<CollectState>(EMPTY_COLLECT)
  const scopeRef = useRef(0)
  const lastSubmission = useRef<{ requests: MistakeCollectionItemRequest[]; key: string } | null>(null)

  useEffect(() => {
    // 换孩子清空结果和重试载荷，避免把上一个孩子的收录结果显示或发给新孩子。
    scopeRef.current += 1
    lastSubmission.current = null
    setState(EMPTY_COLLECT)
  }, [childId])

  const submit = useCallback(
    async (requests: MistakeCollectionItemRequest[], reuseKey?: string) => {
      if (!childId || requests.length === 0) return
      const scope = ++scopeRef.current
      // 复用同一个键重试：断网/失败重发不会产生第二条收录
      const requestKey = reuseKey ?? newRequestKey()
      lastSubmission.current = { requests, key: requestKey }
      setState({ phase: 'submitting', error: '', items: [], status: null, collectionId: null })

      const body: CreateMistakeCollectionRequest = { items: requests }
      let created
      try {
        created = await createMistakeCollection(childId, body, requestKey)
      } catch (error) {
        if (scope !== scopeRef.current) return
        setState({ phase: 'failed', error: describeApiError(error), items: [], status: null, collectionId: null })
        return
      }
      if (scope !== scopeRef.current) return
      setState((prev) => ({ ...prev, phase: 'processing', collectionId: created.collectionId }))

      // 202 只代表受理：必须轮询到终态才算数
      const deadline = Date.now() + POLL_DEADLINE_MS
      let current: MistakeCollectionView | null = null
      while (Date.now() < deadline) {
        try {
          current = await fetchMistakeCollection(childId, created.collectionId)
        } catch (error) {
          if (scope !== scopeRef.current) return
          if (error instanceof NetworkLostError) {
            // 网络断了停在处理中并给重试；直接返回，避免超时分支覆盖错误。
            setState((prev) => ({ ...prev, phase: 'processing', error: describeApiError(error) }))
            return
          }
          setState((prev) => ({ ...prev, phase: 'failed', error: describeApiError(error) }))
          return
        }
        if (scope !== scopeRef.current) return
        setState((prev) => ({ ...prev, items: current!.items, status: current!.status }))
        const settled = current.items.every((item) => item.status !== 'PROCESSING')
        if (settled) {
          setState({
            phase: 'done',
            error: '',
            items: current.items,
            status: current.status,
            collectionId: created.collectionId,
          })
          return
        }
        await sleep(POLL_INTERVAL_MS)
      }
      if (scope !== scopeRef.current) return
      // 未等到全部终态不能标记完成；保留逐题结果，并允许复用原操作继续查询。
      setState((prev) => ({
        ...prev,
        phase: 'processing',
        error: '还在处理中，可以重试或稍后回错题本看看。',
      }))
    },
    [childId],
  )

  const reset = useCallback(() => {
    lastSubmission.current = null
    setState(EMPTY_COLLECT)
  }, [])

  /** 请求结果未知时复用原幂等键，避免已受理的操作被重新创建。 */
  const retryLast = useCallback(() => {
    if (!lastSubmission.current) return
    void submit(lastSubmission.current.requests, lastSubmission.current.key)
  }, [submit])

  /** 只重试失败项：已收录的题不重复提交。 */
  const retryFailed = useCallback(
    (requests: MistakeCollectionItemRequest[], reuseKey?: string) => submit(requests, reuseKey),
    [submit],
  )

  return { ...state, submit, reset, retryFailed, retryLast }
}

/** 幂等键：时间戳 + 随机，够用且不依赖额外依赖。 */
export function newRequestKey(): string {
  return `mistake-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** 逐题失败原因翻译成人话；不透传供应商原文。 */
const ITEM_FAILURE_TEXT: Record<string, string> = {
  MISTAKE_SOURCE_NOT_FOUND: '这次批改里找不到这道题，可能报告已更新。',
  MISTAKE_SOURCE_NOT_ELIGIBLE: '这道题现在是正确的，不需要收录。',
  MISTAKE_SOURCE_REVISION_CONFLICT: '这道题刚被调整过，请刷新报告后再收录。',
  MISTAKE_CLASSIFICATION_FAILED: '没能判断这道题的知识点，可以稍后单拍收录。',
  MISTAKE_CLASSIFIER_UNAVAILABLE: '知识点服务暂时不可用，稍后重试。',
  MISTAKE_INTERNAL_ERROR: '服务出了点问题，稍后重试。',
}

export function describeItemFailure(code: string | null): string {
  return (code && ITEM_FAILURE_TEXT[code]) || '这道题没收录成功，稍后重试。'
}
