/**
 * 小书童前端状态（S8 D 步）。
 *
 * 三条纪律，与 use-review/use-mistakes 同源：
 * ① 一律以服务端为准：消息、回应状态、能否「再想一次」都不在本地猜；
 * ② 换孩子/换会话整体复位并丢弃迟到响应，绝不把上一个对话的消息显示到这一个里；
 * ③ 发消息带幂等键：弱网重试不会多出一条孩子消息（AC-050 可靠性）。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  CreateTutorSessionRequest,
  SendTutorMessageRequest,
  TutorMessageView,
  TutorReplyStatus,
  TutorSessionDetail,
  TutorSessionSummary,
} from '@learna/contracts'
import { NetworkLostError, describeApiError } from './api'
import {
  createTutorSession,
  fetchTutorSession,
  listTutorMessages,
  listTutorSessions,
  retryTutorReply,
  sendTutorMessage,
  subscribeTutorReply,
} from './tutor-api'

/** 轮询从 0.8s 起、逐步放到 2s：替身几毫秒就回，真实模型要几秒，两头都不用等太久。 */
const POLL_START_MS = 800
const POLL_MAX_MS = 2000
/** 超过这个时间还在生成就加一句「还在想」，但**不谎称失败**——服务端仍在跑。 */
const SLOW_AFTER_MS = 90_000
/**
 * S18 动画卡盯梢（拍板 #13 方案 B）：解法先落先达，动画在 worker 里继续生成，
 * 就绪后回写到同一条回应消息上。回应轮询结束（PROCESSING 结束）时卡多半还没到，
 * 所以回应结束后再盯一小会儿，见到卡就停；超时放弃，下次拉取自然刷出。
 */
const ANIMATION_CARD_POLL_MS = 2500

export type TutorLoadPhase = 'idle' | 'loading' | 'ready' | 'failed'

/** 会话来源：解惑页普通聊天 / 专注求助带任务快照 / 直接续开某个会话（历史列表）。 */
export type TutorTarget =
  | { kind: 'general' }
  | { kind: 'focus'; taskId: string; taskTitle: string; subject: string | null }
  | { kind: 'resume'; sessionId: string }

export interface TutorSessionState {
  phase: TutorLoadPhase
  sessionId: string | null
  detail: TutorSessionDetail | null
  /** GENERAL_CHAT 命中同任务未关闭会话时会复用，页面据此不必重置滚动位置 */
  reused: boolean
  error: string
  retry: () => void
}

/**
 * 解析出要用的会话：能建就建（FOCUS_HELP 同任务由服务端复用），历史入口直接续开。
 * 建会话失败不假装成功——页面据此显示「重试」，而不是给一个空对话框。
 */
export function useTutorSession(childId: string, target: TutorTarget): TutorSessionState {
  const [state, setState] = useState<Omit<TutorSessionState, 'retry'>>({
    phase: 'idle',
    sessionId: null,
    detail: null,
    reused: false,
    error: '',
  })
  const scopeRef = useRef(0)
  const [reloadToken, setReloadToken] = useState(0)
  const createKeyRef = useRef('')
  if (!createKeyRef.current) createKeyRef.current = newKey('tutor-session')

  const retry = useCallback(() => {
    // 重试用同一把幂等键：服务端已经建过就返回那一个，不会多开一个空会话
    setReloadToken((n) => n + 1)
  }, [])

  // 目标变了（换任务/换会话）就换一把键，否则会拿到上一个目标的会话
  const targetKey = describeTarget(target)
  useEffect(() => {
    createKeyRef.current = newKey('tutor-session')
  }, [targetKey])

  useEffect(() => {
    const scope = ++scopeRef.current
    if (!childId) {
      setState({ phase: 'idle', sessionId: null, detail: null, reused: false, error: '' })
      return
    }
    const run = async () => {
      if (target.kind === 'resume') {
        setState({ phase: 'loading', sessionId: target.sessionId, detail: null, reused: true, error: '' })
        try {
          const detail = await fetchTutorSession(childId, target.sessionId)
          if (scope !== scopeRef.current) return
          setState({ phase: 'ready', sessionId: detail.sessionId, detail, reused: true, error: '' })
        } catch (error) {
          if (scope !== scopeRef.current) return
          setState({ phase: 'failed', sessionId: null, detail: null, reused: false, error: describeApiError(error) })
        }
        return
      }

      setState((previous) => ({ ...previous, phase: previous.sessionId ? 'ready' : 'loading', error: '' }))
      try {
        const created = await createTutorSession(childId, toRequestBody(target), createKeyRef.current)
        if (scope !== scopeRef.current) return
        const detail = await fetchTutorSession(childId, created.sessionId)
        if (scope !== scopeRef.current) return
        setState({ phase: 'ready', sessionId: created.sessionId, detail, reused: created.reused, error: '' })
      } catch (error) {
        if (scope !== scopeRef.current) return
        setState({ phase: 'failed', sessionId: null, detail: null, reused: false, error: describeApiError(error) })
      }
    }
    void run()
  }, [childId, targetKey, reloadToken, target])

  return { ...state, retry }
}

export interface TutorHistoryState {
  phase: TutorLoadPhase
  items: TutorSessionSummary[]
  error: string
  reload: () => void
}

/**
 * 以前聊过的对话：换机后能找回会话的入口（AC-050 会话与消息可查回）。
 * 只在新对话的空态里用，所以 `enabled` 为假时不发请求。
 */
export function useTutorHistory(childId: string, enabled: boolean, excludeSessionId: string | null): TutorHistoryState {
  const [phase, setPhase] = useState<TutorLoadPhase>('idle')
  const [items, setItems] = useState<TutorSessionSummary[]>([])
  const [error, setError] = useState('')
  const [token, setToken] = useState(0)

  useEffect(() => {
    if (!enabled || !childId) {
      setPhase('idle')
      setItems([])
      return
    }
    let cancelled = false
    setPhase('loading')
    void (async () => {
      try {
        const page = await listTutorSessions(childId)
        if (cancelled) return
        // 当前这条对话不进历史列表：它就是「眼前的这个」
        setItems(page.items.filter((item) => item.sessionId !== excludeSessionId).slice(0, 5))
        setPhase('ready')
      } catch (caught) {
        if (cancelled) return
        // 历史取不到不影响新对话：如实留空并说明，不假装「没有历史」
        setError(describeApiError(caught))
        setPhase('failed')
      }
    })()
    return () => {
      cancelled = true
    }
  }, [childId, enabled, excludeSessionId, token])

  return { phase, items, error, reload: () => setToken((value) => value + 1) }
}

/** 流式半成品：finished 表示服务端已结束生成，但正式消息可能还没被拉到列表里。 */
export interface StreamingReply {
  childMessageId: string
  text: string
  fullSolution: string
  finished?: boolean
}

export interface TutorConversationState {
  phase: TutorLoadPhase
  messages: TutorMessageView[]
  /** PROCESSING = 小书童正在想；FAILED = 生成失败（可「再想一次」） */
  replyStatus: TutorReplyStatus | null
  /** 等太久（>90s）仍在生成：界面加一句诚实的「还在想」 */
  slow: boolean
  error: string
  /** 正在发出去的那句话：界面拿它画一个「发送中」气泡，成功后由服务端消息替换 */
  pendingText: string | null
  /** 流式半成品；正式消息到位后由 hook 清空（BUG-003） */
  streamingReply: StreamingReply | null
  sendError: string
  sending: boolean
  hasEarlier: boolean
  loadingEarlier: boolean
  /** 返回是否发成功：失败由页面把那句话放回输入框，绝不悄悄吞掉孩子的输入 */
  send: (payload: SendTutorMessageRequest) => Promise<boolean>
  retryReply: (messageId: string) => Promise<boolean>
  loadEarlier: () => Promise<void>
  clearSendError: () => void
  /** S18：动画卡后补就绪的轻提示；发送下一条时自动清 */
  animationReadyHint: string | null
  clearAnimationReadyHint: () => void
}

export function useTutorConversation(
  childId: string,
  sessionId: string | null,
): TutorConversationState {
  const [messages, setMessages] = useState<TutorMessageView[]>([])
  const [phase, setPhase] = useState<TutorLoadPhase>('idle')
  const [replyStatus, setReplyStatus] = useState<TutorReplyStatus | null>(null)
  const [slow, setSlow] = useState(false)
  const [error, setError] = useState('')
  const [pendingText, setPendingText] = useState<string | null>(null)
  /**
   * 流式半成品（BUG-003）：独立于消息列表保存，不能直接挂在孩子消息的 replyPartial 上——
   * 服务端一置 COMPLETED 就清空 partial，而正式助手消息要等下一次轮询才回来，
   * 中间那段空档会让占位气泡先消失、再重挂一遍。
   */
  const [streamingReply, setStreamingReply] = useState<StreamingReply | null>(null)
  const [sendError, setSendError] = useState('')
  const [sending, setSending] = useState(false)
  const [hasEarlier, setHasEarlier] = useState(false)
  const [loadingEarlier, setLoadingEarlier] = useState(false)

  const scopeRef = useRef(0)
  const sendKeyRef = useRef('')
  /** 最近一条已加载消息：轮询与上滑都以它为锚点（避免翻页后算错区间） */
  const newestIdRef = useRef<string | null>(null)
  const oldestIdRef = useRef<string | null>(null)
  const generatingSinceRef = useRef<number | null>(null)

  const merge = useCallback((incoming: TutorMessageView[], placement: 'append' | 'prepend') => {
    if (incoming.length === 0) return
    setMessages((previous) => {
      const seen = new Set(previous.map((message) => message.messageId))
      const fresh = incoming.filter((message) => !seen.has(message.messageId))
      if (fresh.length === 0) return previous
      return placement === 'prepend' ? [...fresh, ...previous] : [...previous, ...fresh]
    })
  }, [])

  /** 动画卡就绪轻提示（拍板 #13）：见到卡从无到有时置一句话，发送下一条时清掉。 */
  const [animationReadyHint, setAnimationReadyHint] = useState<string | null>(null)

  /**
   * 刷最新一页并**原地更新**已有条目：动画卡后补改的是旧消息（同 messageId），
   * 追加式 merge 看不见这种变化。返回「最后一条小书童消息是否刚长出卡」，
   * 给盯梢循环提前收工用。
   */
  const refreshTail = useCallback(async (): Promise<boolean> => {
    if (!childId || !sessionId) return false
    const page = await listTutorMessages(childId, sessionId)
    let cardArrived = false
    setMessages((previous) => {
      const freshById = new Map(page.items.map((message) => [message.messageId, message]))
      const lastAssistantId = [...page.items].reverse().find((message) => message.role === 'ASSISTANT')?.messageId
      cardArrived =
        !!lastAssistantId &&
        !!freshById.get(lastAssistantId)?.animationCard &&
        !previous.some(
          (message) => message.messageId === lastAssistantId && message.animationCard,
        )
      return previous.map((message) => freshById.get(message.messageId) ?? message)
    })
    return cardArrived
  }, [childId, sessionId])

  // 回应结束后的动画卡盯梢：只在新回应且卡还没到时盯，见到卡置轻提示并停
  useEffect(() => {
    if (replyStatus === 'PROCESSING' || phase !== 'ready' || !childId || !sessionId) return
    // 不只盯最后一条：孩子继续提问时，前一条解法仍可能在制作动画。
    if (!messages.some((message) => message.animationState === 'GENERATING')) return
    let cancelled = false
    const tick = async () => {
      while (!cancelled) {
        await sleep(ANIMATION_CARD_POLL_MS)
        if (cancelled) return
        try {
          const arrived = await refreshTail()
          if (cancelled) return
          if (arrived) {
            setAnimationReadyHint('动画讲解好了，点开看看')
            return
          }
        } catch {
          continue
        }
      }
    }
    void tick()
    return () => {
      cancelled = true
    }
  }, [replyStatus, phase, childId, sessionId, messages, refreshTail])

  // 首次进入（或换会话）：取最新一页，并把在途状态接上（切回来时回应可能还在生成）
  useEffect(() => {
    const scope = ++scopeRef.current
    setMessages([])
    setHasEarlier(false)
    newestIdRef.current = null
    oldestIdRef.current = null
    setSendError('')
    setPendingText(null)
    setStreamingReply(null)
    if (!childId || !sessionId) {
      setPhase('idle')
      setReplyStatus(null)
      return
    }
    setPhase('loading')
    setError('')
    void (async () => {
      try {
        const page = await listTutorMessages(childId, sessionId)
        if (scope !== scopeRef.current) return
        setMessages(page.items)
        newestIdRef.current = page.items.at(-1)?.messageId ?? null
        oldestIdRef.current = page.items[0]?.messageId ?? null
        setHasEarlier(page.previousCursor !== null)
        setReplyStatus(page.replyStatus)
        generatingSinceRef.current = page.replyStatus === 'PROCESSING' ? Date.now() : null
        setPhase('ready')
      } catch (caught) {
        if (scope !== scopeRef.current) return
        setError(describeApiError(caught))
        setPhase('failed')
      }
    })()
  }, [childId, sessionId])

  /** 取一次新消息：轮询与「刚发完」都用它，避免两处各写一遍合并逻辑。 */
  const pullNewer = useCallback(async (scope: number): Promise<TutorReplyStatus | null> => {
    if (!childId || !sessionId) return null
    const page = await listTutorMessages(childId, sessionId, {
      ...(newestIdRef.current ? { afterMessageId: newestIdRef.current } : {}),
    })
    if (scope !== scopeRef.current) return null
    merge(page.items, 'append')
    if (page.items.length > 0) newestIdRef.current = page.items.at(-1)!.messageId
    if (oldestIdRef.current === null) oldestIdRef.current = page.items[0]?.messageId ?? null
    return page.replyStatus
  }, [childId, sessionId, merge])

  // 流连接只传已持久化的快照；换会话或结束时关闭，断线由轮询恢复。
  useEffect(() => {
    if (replyStatus !== 'PROCESSING' || !childId || !sessionId) return
    const scope = scopeRef.current
    return subscribeTutorReply(childId, sessionId, (snapshot) => {
      if (scope !== scopeRef.current || !snapshot.messageId) return
      if (snapshot.partial && (snapshot.partial.text || snapshot.partial.fullSolution)) {
        // 半成品：整份替换，界面据此逐字增长。
        setStreamingReply({
          childMessageId: snapshot.messageId,
          text: snapshot.partial.text,
          fullSolution: snapshot.partial.fullSolution,
        })
        return
      }
      // 服务端说这一轮结束了但没给新的半成品：占位先冻结在当前文字上，
      // 立刻补拉一次，别等轮询退避；拿到正式消息后由下面的 effect 收尾。
      setStreamingReply((previous) => previous && previous.childMessageId === snapshot.messageId
        ? { ...previous, finished: true }
        : previous)
      void pullNewer(scopeRef.current).then((next) => {
        if (scope !== scopeRef.current) return
        setReplyStatus(next)
      }).catch(() => {
        // 拉取失败交给轮询兜底，占位不会消失。
      })
    })
  }, [replyStatus, childId, sessionId, pullNewer])

  /**
   * 收尾占位（BUG-003）：只有「正式助手消息已经进了列表」才撤掉半成品，
   * 保证撤销与正式消息同一次渲染发生——否则中间会出现空白或整段重画。
   * 兜底：冻结超过 2 秒仍未等到正式消息（例如这条消息被判失败），也必须撤，
   * 否则占位会一直挂在那里挡住「正在想…」。
   */
  useEffect(() => {
    if (!streamingReply) return
    const replyArrived = messages.some(
      (message) => message.role === 'ASSISTANT' && message.messageId > streamingReply.childMessageId,
    )
    if (replyArrived || !streamingReply.finished) {
      if (replyArrived) setStreamingReply(null)
      return
    }
    const timer = setTimeout(() => setStreamingReply(null), 2_000)
    return () => clearTimeout(timer)
  }, [messages, streamingReply])

  // 在途回应：一直轮询到服务端说结束（轮询期间只更新状态，不改其它界面状态）
  useEffect(() => {
    if (replyStatus !== 'PROCESSING' || !childId || !sessionId) {
      setSlow(false)
      return
    }
    const scope = scopeRef.current
    let cancelled = false
    let delay = POLL_START_MS
    generatingSinceRef.current ??= Date.now()

    const loop = async () => {
      while (!cancelled) {
        await sleep(delay)
        delay = Math.min(Math.round(delay * 1.4), POLL_MAX_MS)
        if (cancelled) return
        try {
          const next = await pullNewer(scope)
          if (next === 'PROCESSING') await refreshTail()
          if (cancelled) return
          // null = 服务端已没有在途回应：必须照实落成 null，否则「正在想」会永远停在那里
          setReplyStatus(next)
          if (next !== 'PROCESSING') return
        } catch {
          // 轮询失败不改结论：继续保持 PROCESSING，下一轮再试（断网时全局提示已给出）
          continue
        }
        const waited = Date.now() - (generatingSinceRef.current ?? Date.now())
        if (waited > SLOW_AFTER_MS) setSlow(true)
      }
    }
    void loop()
    return () => {
      cancelled = true
    }
  }, [replyStatus, childId, sessionId, pullNewer, refreshTail])

  const send = useCallback(
    async (payload: SendTutorMessageRequest): Promise<boolean> => {
      if (!childId || !sessionId) return false
      if (!sendKeyRef.current) sendKeyRef.current = newKey('tutor-message')
      setSending(true)
      setSendError('')
      setPendingText(payload.text ?? (payload.stillStuck ? null : '这道题我不会，帮我看看'))
      try {
        const sent = await sendTutorMessage(childId, sessionId, payload, sendKeyRef.current)
        // 只有发成功才换键：失败重试用同一把，服务端不会多存一条
        sendKeyRef.current = ''
        setPendingText(null)
        setAnimationReadyHint(null)
        generatingSinceRef.current = Date.now()
        // 发完立刻补一次：回应可能几毫秒就落库，省掉一轮 800ms 的等待
        setReplyStatus((await pullNewer(scopeRef.current)) ?? sent.replyStatus)
        return true
      } catch (caught) {
        setSendError(describeApiError(caught))
        return false
      } finally {
        setSending(false)
      }
    },
    [childId, sessionId, pullNewer],
  )

  const retryReply = useCallback(
    async (messageId: string): Promise<boolean> => {
      if (!childId || !sessionId) return false
      setSendError('')
      try {
        const sent = await retryTutorReply(childId, sessionId, messageId)
        setReplyStatus(sent.replyStatus)
        generatingSinceRef.current = Date.now()
        return true
      } catch (caught) {
        setSendError(describeApiError(caught))
        return false
      }
    },
    [childId, sessionId],
  )

  const loadEarlier = useCallback(async () => {
    if (!childId || !sessionId || !oldestIdRef.current || loadingEarlier) return
    setLoadingEarlier(true)
    try {
      const page = await listTutorMessages(childId, sessionId, { beforeMessageId: oldestIdRef.current })
      merge(page.items, 'prepend')
      if (page.items.length > 0) oldestIdRef.current = page.items[0]!.messageId
      setHasEarlier(page.previousCursor !== null)
    } catch (caught) {
      // 翻历史失败不打断当前对话：保留已加载内容，只提示一句
      setSendError(describeApiError(caught))
    } finally {
      setLoadingEarlier(false)
    }
  }, [childId, sessionId, loadingEarlier, merge])

  const clearSendError = useCallback(() => setSendError(''), [])

  return {
    phase,
    messages,
    replyStatus,
    slow,
    error,
    pendingText,
    streamingReply,
    sendError,
    sending,
    hasEarlier,
    loadingEarlier,
    send,
    retryReply,
    loadEarlier,
    clearSendError,
    animationReadyHint,
    clearAnimationReadyHint: () => setAnimationReadyHint(null),
  }
}

function toRequestBody(target: TutorTarget): CreateTutorSessionRequest {
  if (target.kind === 'focus') {
    return {
      type: 'FOCUS_HELP',
      taskId: target.taskId,
      taskTitle: target.taskTitle,
      ...(target.subject ? { subject: target.subject } : {}),
    }
  }
  return { type: 'GENERAL_CHAT' }
}

/** 目标指纹：同一目标内不要重复建会话，换了目标必须换一把幂等键。 */
function describeTarget(target: TutorTarget): string {
  if (target.kind === 'focus') return `focus:${target.taskId}`
  if (target.kind === 'resume') return `resume:${target.sessionId}`
  return 'general'
}

function newKey(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** 网络类错误在页面上有全局提示，这里只用来判断要不要再弹一次。 */
export function isNetworkError(error: unknown): boolean {
  return error instanceof NetworkLostError
}
