/**
 * 落库行 → 对外形状（D5）：只在 Controller/Service 边界做一次映射，
 * 数据库列名与情绪分档不泄漏给孩子端（孩子不需要看到「AI 判定我有情绪」）。
 */
import type {
  DictationCandidateView,
  DictationCard,
  DictationWordCard,
  TutorAnimationCard,
  TutorAnimationFailReason,
  TutorAnimationProgress,
  TutorAnimationStep,
  TutorAnimationStepKey,
  TutorAnimationStepStatus,
  TutorClarificationOption,
  TutorEmotionLevel,
  TutorIntent,
  TutorMessageView,
  TutorReplyStatus,
  TutorSessionDetail,
  TutorSessionSummary,
  TutorSessionStatus,
  TutorSessionType,
  WebSearchSourceView,
} from '@learna/contracts'
import type { AnimationArtifact, ChatMessage, TutorSession } from '../generated/client'

export function toSessionSummary(row: TutorSession): TutorSessionSummary {
  return {
    sessionId: row.sessionId,
    type: row.type as TutorSessionType,
    title: row.title,
    status: row.status as TutorSessionStatus,
    lastMessageAt: row.lastMessageAt.toISOString(),
  }
}

export function toSessionDetail(row: TutorSession): TutorSessionDetail {
  return {
    sessionId: row.sessionId,
    childId: row.childId,
    type: row.type as TutorSessionType,
    status: row.status as TutorSessionStatus,
    relatedTaskId: row.relatedTaskId,
    taskTitle: row.taskTitle,
    subject: row.subject,
    createdAt: row.createdAt.toISOString(),
    lastMessageAt: row.lastMessageAt.toISOString(),
  }
}

/** 媒体地址由调用方按需签名：没有图片时恒 null，避免前端拿空串去拼 URL。 */
export function toMessageView(
  row: ChatMessage,
  imageUrl: string | null,
  animationCard: TutorAnimationCard | null = null,
): TutorMessageView {
  const view: TutorMessageView = {
    messageId: row.messageId,
    sessionId: row.sessionId,
    role: row.role as TutorMessageView['role'],
    text: row.text,
    imageId: row.imageRef,
    imageUrl,
    stillStuck: row.stillStuck,
    createdAt: row.createdAt.toISOString(),
  }
  if (row.role === 'CHILD' && row.replyState === 'PROCESSING' && (row.replyPartialText || row.replyPartialSolution)) {
    view.replyPartial = { text: row.replyPartialText ?? '', fullSolution: row.replyPartialSolution ?? '' }
  }
  const clarification = parseClarificationOptions(row.clarificationOptions)
  if (clarification) view.clarificationOptions = clarification
  // 动画卡后补（拍板 #13 方案 B）：READY 才有卡；GENERATING/ABANDONED 由调用方传 null
  if (animationCard) view.animationCard = animationCard
  attachAnimationState(view, row, animationCard)
  const dictation = parseDictationCard(row.dictationCard)
  if (dictation.card) view.dictationCard = dictation.card
  if (dictation.candidates) view.dictationCandidates = dictation.candidates
  if (dictation.wordCard) view.dictationWordCard = dictation.wordCard
  const webSources = parseWebSources(row.webSources)
  if (webSources) view.webSources = webSources
  if (row.fullSolution) view.fullSolution = row.fullSolution
  if (row.speakable !== null) view.speakable = row.speakable
  const intent = asIntent(row.intent)
  if (intent) view.intent = intent
  return view
}

const ANIMATION_STEP_KEYS: readonly unknown[] = ['SOLVE', 'WRITE', 'RENDER', 'CHECK']
const ANIMATION_STEP_STATUSES: readonly unknown[] = ['RUNNING', 'DONE', 'FAILED']
const ANIMATION_FAIL_REASONS: readonly unknown[] = ['NOT_SUPPORTED', 'PROBLEM_UNCLEAR', 'UNSOLVABLE', 'SOLVE_MISMATCH', 'ATTEMPTS_EXHAUSTED', 'UNAVAILABLE']

/**
 * 动画的三个字段一起定（拍板 #13/#17）。
 * 超时可能是进程中断，也可能是后台仍在处理；只报告未知，不伪称失败。
 * 进度在「还在制作」和「没做成」时给：后者要显示哪一步没通过。已经标成未知了还报步骤，
 * 等于和孩子说还在做，所以 UNKNOWN 不带。
 */
function attachAnimationState(view: TutorMessageView, row: ChatMessage, animationCard: TutorAnimationCard | null): void {
  if (row.animationState === 'GENERATING') {
    view.animationState = Date.now() - row.createdAt.getTime() > 10 * 60_000 ? 'UNKNOWN' : 'GENERATING'
    const progress = view.animationState === 'GENERATING' ? parseAnimationProgress(row.animationProgress) : null
    if (progress) view.animationProgress = progress
    return
  }
  if (row.animationState === 'READY') {
    view.animationState = animationCard ? 'READY' : 'UNAVAILABLE'
    return
  }
  if (row.animationState === 'UNAVAILABLE') {
    view.animationState = 'UNAVAILABLE'
    const failReason = asAnimationFailReason(row.animationFailReason)
    if (failReason) view.animationFailReason = failReason
    // S34：没做成时步骤表保留下来，孩子能看到是哪一步没通过；再附上能直接给他看的那一句原因。
    const progress = parseAnimationProgress(row.animationProgress)
    if (progress) view.animationProgress = progress
    if (typeof row.animationFailDetail === 'string' && row.animationFailDetail.trim()) {
      view.animationFailDetail = row.animationFailDetail.trim()
    }
  }
}

/**
 * 进度列只认步骤码、状态和正整数个数：形状不符就当没有，坏数据不进孩子端。
 * S34 之前的历史行是 `{ phase }` 形状，解析不出步骤列表时按「没有进度」处理，
 * 前端回退到通用文案，不把旧结构硬塞进新契约。
 */
export function parseAnimationProgress(raw: unknown): TutorAnimationProgress | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const data = raw as Record<string, unknown>
  if (!Array.isArray(data.steps) || data.steps.length === 0) {
    return null
  }
  const steps: TutorAnimationStep[] = []
  for (const entry of data.steps) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      return null
    }
    const record = entry as Record<string, unknown>
    if (!ANIMATION_STEP_KEYS.includes(record.key) || !ANIMATION_STEP_STATUSES.includes(record.status)) {
      return null
    }
    const step: TutorAnimationStep = {
      key: record.key as TutorAnimationStepKey,
      status: record.status as TutorAnimationStepStatus,
    }
    if (isPositiveInteger(record.count)) {
      step.count = record.count
    }
    steps.push(step)
  }
  return { steps }
}

/** 原因分类是后来加的列：历史消息和库里出现别的值一律当「没有分类」，前端用通用文案。 */
export function asAnimationFailReason(raw: string | null): TutorAnimationFailReason | null {
  return ANIMATION_FAIL_REASONS.includes(raw) ? (raw as TutorAnimationFailReason) : null
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0
}

/** 动画产物行 → 对外卡片：签名地址由调用方现签；标题与幕数按 kind 取——scene 从脚本快照读，free-page 从 pageMeta 读。 */
export function toAnimationCard(
  artifact: AnimationArtifact,
  url: string,
): TutorAnimationCard {
  // 自由页产物（S23）：sceneScript 为空，页面元信息在 pageMeta。
  if (artifact.kind === 'free-page') {
    const meta = artifact.pageMeta as { title?: unknown; stageCount?: unknown } | null
    const title = typeof meta?.title === 'string' && meta.title ? meta.title : '动画讲解'
    const stageCount = typeof meta?.stageCount === 'number' && Number.isInteger(meta.stageCount) && meta.stageCount > 0 ? meta.stageCount : 0
    return { title, model: artifact.model, url, stageCount }
  }
  const script = artifact.sceneScript as { meta?: { title?: string }; stages?: unknown[] } | null
  const title = script?.meta?.title ?? '动画讲解'
  return {
    title,
    model: artifact.model,
    url,
    stageCount: Array.isArray(script?.stages) ? script.stages.length : 0,
  }
}

/** 意图是历史列，旧行或脏值一律当「未标注」：前端会退回原行为，不因此拿不到消息。 */
export function asIntent(raw: string | null): TutorIntent | null {
  switch (raw) {
    case 'QUESTION':
    case 'MISTAKE_REVIEW':
    case 'INSIGHT_ANALYSIS':
    case 'TASK_HELP':
    case 'SMALL_TALK':
    case 'DICTATION':
    case 'WEB_LOOKUP':
    case 'SAFETY_REFUSAL':
      return raw
    default:
      return null
  }
}

/**
 * 联网来源列：{ query, sources: [{ title, url, siteName }] }（2026-12-07）。
 * 只认 http(s) 链接——这一列将来要渲染成可点开的地址，别让脏数据变成奇怪的跳转。
 */
export function parseWebSources(raw: unknown): TutorMessageView['webSources'] | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null
  }
  const record = raw as Record<string, unknown>
  if (!Array.isArray(record.sources)) {
    return null
  }
  const sources = record.sources.flatMap((item): WebSearchSourceView[] => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return []
    }
    const source = item as Record<string, unknown>
    const url = typeof source.url === 'string' ? source.url.trim() : ''
    if (!/^https?:\/\//i.test(url)) {
      return []
    }
    return [{
      title: typeof source.title === 'string' ? source.title : url,
      url,
      siteName: typeof source.siteName === 'string' ? source.siteName : '',
    }]
  })
  return sources.length > 0 ? sources : null
}

/** 听写卡片列：{ card } 唯一命中 / { candidates } 多候选 / { wordCard } 词条确认卡（S26）；形状不符当没有。 */
export function parseDictationCard(raw: unknown): {
  card?: DictationCard
  candidates?: DictationCandidateView[]
  wordCard?: DictationWordCard
} {
  if (!raw || typeof raw !== 'object') return {}
  const data = raw as { card?: unknown; candidates?: unknown; wordCard?: unknown }
  const result: { card?: DictationCard; candidates?: DictationCandidateView[]; wordCard?: DictationWordCard } = {}

  const card = data.card as DictationCard | undefined
  if (
    card &&
    typeof card === 'object' &&
    typeof card.sectionId === 'string' &&
    typeof card.materialTitle === 'string' &&
    Array.isArray(card.words) &&
    card.words.length > 0 &&
    card.words.every((word) => typeof word.word === 'string' && word.word.length > 0)
  ) {
    result.card = card
  }

  if (Array.isArray(data.candidates) && data.candidates.length > 0) {
    const candidates = data.candidates.filter(
      (item): item is DictationCandidateView =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as DictationCandidateView).sectionId === 'string' &&
        typeof (item as DictationCandidateView).materialTitle === 'string',
    )
    if (candidates.length > 0) result.candidates = candidates
  }

  const wordCard = data.wordCard as DictationWordCard | undefined
  if (
    wordCard &&
    typeof wordCard === 'object' &&
    (wordCard.source === 'PHOTO' || wordCard.source === 'MATERIAL' || wordCard.source === 'CONVERSATION') &&
    typeof wordCard.sectionId === 'string' &&
    typeof wordCard.sourceLabel === 'string' &&
    Array.isArray(wordCard.words) &&
    wordCard.words.length > 0 &&
    wordCard.words.every((word) => typeof word.entryId === 'string' && typeof word.word === 'string' && word.word.length > 0)
  ) {
    result.wordCard = wordCard
  }
  return result
}

/** JSON 列是外部输入的回放：形状不符就当没有，不把坏数据塞给孩子端。 */
export function parseClarificationOptions(raw: unknown): TutorClarificationOption[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null
  const options = raw.filter(
    (item): item is TutorClarificationOption =>
      Boolean(item) &&
      typeof item === 'object' &&
      typeof (item as TutorClarificationOption).mistakeId === 'string' &&
      typeof (item as TutorClarificationOption).questionExcerpt === 'string' &&
      typeof (item as TutorClarificationOption).knowledgePointLabel === 'string',
  )
  return options.length > 0 ? options : null
}

/** 回应状态只有三态，库里出现别的值说明数据被写坏：按 PROCESSING 处理，让孩子继续等而不是静默丢回应。 */
export function asReplyStatus(raw: string | null): TutorReplyStatus | null {
  if (raw === 'PROCESSING' || raw === 'COMPLETED' || raw === 'FAILED') return raw
  return null
}

export function asEmotionLevel(raw: string): TutorEmotionLevel {
  if (raw === 'MILD' || raw === 'SEVERE' || raw === 'INAPPROPRIATE') return raw
  return 'NONE'
}
