/**
 * S8 小书童辅导：会话与消息的对外形状，以及 tutor 消费的内部查询契约。
 * 消息正文一律为 Markdown 子集 + LaTeX 源文（拍板 #10），渲染由客户端完成（拍板 #11）；
 * 本文件只放类型，运行时代码禁止。
 */
import type { InsightLevel } from './insights'
import type { MistakeSubject } from './mistakes'
import type { DictatableKind, MaterialEntryKind } from './materials'

// --- 会话 ---

/** 只有这两个入口，无模式切换（拍板 #1）：解惑页普通聊天 / 专注途中求助。 */
export type TutorSessionType = 'GENERAL_CHAT' | 'FOCUS_HELP'

export type TutorSessionStatus = 'OPEN' | 'CLOSED'

/**
 * 回应生成状态：PROCESSING = worker 在生成（客户端轮询）；COMPLETED = assistant 消息已落库；
 * FAILED = 生成失败（明确失败码，不伪装成正常回应，拍板 #14 兜底纪律同源）。
 */
export type TutorReplyStatus = 'PROCESSING' | 'COMPLETED' | 'FAILED'

export interface CreateTutorSessionRequest {
  type: TutorSessionType
  /** FOCUS_HELP 必带；任务快照建会话时拷贝，不回查 task（拍板 #1） */
  taskId?: string
  taskTitle?: string
  subject?: string
}

export interface CreateTutorSessionResponse {
  sessionId: string
  type: TutorSessionType
  /** FOCUS_HELP 命中同任务未关闭会话直接复用不新建（拍板 #1）；前端据此决定要不要重置滚动位置 */
  reused: boolean
}

/** 会话列表项：标题摘要 GENERAL_CHAT 取首条孩子消息、FOCUS_HELP 取任务标题。 */
export interface TutorSessionSummary {
  sessionId: string
  type: TutorSessionType
  title: string
  status: TutorSessionStatus
  lastMessageAt: string
}

export interface ListTutorSessionsResponse {
  items: TutorSessionSummary[]
  nextCursor: string | null
}

export interface TutorSessionDetail {
  sessionId: string
  childId: string
  type: TutorSessionType
  status: TutorSessionStatus
  /** 任务上下文快照（建会话时拷贝的展示性信息，拍板 #1） */
  relatedTaskId: string | null
  taskTitle: string | null
  subject: string | null
  createdAt: string
  lastMessageAt: string
}

// --- 消息 ---

export type TutorMessageRole = 'CHILD' | 'ASSISTANT'

/**
 * 情绪与安全分档（PRD 4.6，阈值偏敏感、宁可错判）。
 * 只存服务端并按需进事件；**不回传孩子端**——孩子不需要看到「AI 判定我有情绪」。
 */
export type TutorEmotionLevel = 'NONE' | 'MILD' | 'SEVERE' | 'INAPPROPRIATE'

/**
 * 回应所属意图（拍板 #15）：六类 + 联网查资料 + 安全拒答。
 * 回传孩子端只为一件事：判断这条回应该不该出「还是不会，看完整解法」——
 * 学情分析、闲聊、拒答后面接一句「还是不会」没有对象，问不出解法。
 * DICTATION（S13）：孩子说「听写 unit4」，回应带词表/候选卡片，不接完整解法。
 * WEB_LOOKUP（2026-12-07）：孩子要查课外资料（做手抄报、查最新信息、明确说「帮我查」），
 * 回应附来源链接；它不是解题，不接完整解法。
 */
export type TutorIntent =
  | 'QUESTION'
  | 'MISTAKE_REVIEW'
  | 'INSIGHT_ANALYSIS'
  | 'TASK_HELP'
  | 'SMALL_TALK'
  | 'DICTATION'
  | 'WEB_LOOKUP'
  | 'SAFETY_REFUSAL'

/**
 * 联网搜索的一条来源（2026-12-07，WEB_LOOKUP 意图）：回应附在消息上，孩子端展示「来源」，
 * 家长可点开核对。只回传展示需要的字段，不回传摘要正文（正文已由小书童消化进回答）。
 */
export interface WebSearchSourceView {
  title: string
  url: string
  siteName: string
}

/** 多命中时的候选卡片（拍板 #3）：让孩子点选，小书童不猜。 */
export interface TutorClarificationOption {
  mistakeId: string
  /** 题干摘要，卡片主文案 */
  questionExcerpt: string
  knowledgePointLabel: string
}

/** 听写候选卡片（S13 D 步）：同名板块跨多份资料时让孩子点一份，小书童不猜。 */
export interface DictationCandidateView {
  materialId: string
  materialTitle: string
  sectionId: string
  sectionLabel: string
  entryCount: number
  /** 对话口径下的听写类型（S14）：MIXED=混排，点卡片时透传到词表接口。 */
  kind: DictatableKind | 'MIXED'
}

/** 听写词表卡片（S13 D 步）：唯一命中直接带全量词表快照，点「开始听写」即建任务。 */
export interface DictationCard {
  materialId: string
  materialTitle: string
  sectionId: string
  sectionLabel: string
  /** S14 混排：未指定类型时为 MIXED（词句全部可听写词条）。 */
  kind: MaterialEntryKind | 'MIXED'
  /** 全量词表快照（听写漏词是事故级错误，不做 top-K 截断）；entryId 供结果回传对账 */
  words: { entryId: string; word: string; meaning: string; kind?: DictatableKind }[]
}

/**
 * 词条级听写卡（S26）：先确认再开始。词条来自孩子拍的照片或教辅里的词条，
 * 卡上列全部词条并允许取消勾选，点「开始听写」时按勾选子集建 standalone 任务。
 */
export interface DictationWordCard {
  /** PHOTO=拍照提取；MATERIAL=教辅词条检索 */
  source: 'PHOTO' | 'MATERIAL' | 'CONVERSATION'
  /** 幂等键的来源部分：photo:<孩子消息 id>（勾选哈希由任务服务补）/ words:（勾选 entryId 哈希由任务服务补） */
  sectionId: string
  /** 卡面来源说明：这张照片里的 N 个词 / 来自《资料名》的 N 个词 */
  sourceLabel: string
  /** 词条口径（S14）：MIXED=混排 */
  kind: MaterialEntryKind | 'MIXED'
  /** 全量词条（拍照一页全带、不截断），勾选由客户端在本次交互里决定，不写回 */
  words: { entryId: string; word: string; meaning: string; kind?: DictatableKind }[]
  /** 只发照片没说听写：附确认卡并在回复末尾问一句，不点开始不建任务 */
  askFirst?: boolean
}

/** 讲解动画卡（S18）：仅 stillStuck 后的完整解法消息携带。 */
export interface TutorAnimationCard {
  /** 卡片标题，如「鸡兔同笼 · 动画讲解」 */
  title: string
  /** 动画产物的模型标识：S34 起只有 'free-page'；历史消息可能带旧场景产物的 'auto' 或模板 ID。 */
  model: string
  /**
   * 渲染产物（单文件 HTML）的短时效签名地址（10 分钟，同 imageUrl 先例）：
   * 过期重新拉消息即可（方案 B 拍板 #13：解法先到，卡后补同一条消息）。
   */
  url: string
  /** 幕数（自动讲解进度提示用，即 stages.length） */
  stageCount: number
}

/**
 * 动画制作走到了哪一步（S34 拍板）：解题、写页面、跑页面、核对结论。
 * 每一步都要让孩子看见「在做 / 做完了 / 没通过」，失败时指出是哪一步。
 */
export type TutorAnimationStepKey = 'SOLVE' | 'WRITE' | 'RENDER' | 'CHECK'

export type TutorAnimationStepStatus = 'RUNNING' | 'DONE' | 'FAILED'

/**
 * 一步的状态（S34）：只带步骤码、状态和个数，结构上放不下模型原话、计划与计算结果——
 * 孩子不会在动画出来前看到答案，也不会看到一份随后可能被推翻的计划。
 */
export interface TutorAnimationStep {
  key: TutorAnimationStepKey
  status: TutorAnimationStepStatus
  /** 已验证过的结果个数或幕数这类计数；刻意不含答案数值 */
  count?: number
}

/**
 * 动画制作进度（S34）：步骤按发生顺序追加，最后一项就是当前那一步。
 * 失败时最后一项是 FAILED，前端据此指出是哪一步没通过。
 */
export interface TutorAnimationProgress {
  steps: TutorAnimationStep[]
}

/**
 * 动画没做成的原因分类（S18 拍板 #17）：只分孩子能理解、能据此决定怎么办的几类，
 * 细节留在服务端日志。历史消息没有分类，前端用通用文案。
 */
export type TutorAnimationFailReason =
  /** 这道题不属于现在能演示的类型，或题设映射不到画布 */
  | 'NOT_SUPPORTED'
  /** 多轮对话里没弄清楚要看的是哪道题 */
  | 'PROBLEM_UNCLEAR'
  /** 解题说这道题算不出结果（条件不足、没有可复算的数值答案）——是题目本身的问题 */
  | 'UNSOLVABLE'
  /** 解出了答案，但程序核对不过，重解一次仍不过——是我没算对，不是题的问题 */
  | 'SOLVE_MISMATCH'
  /** 试了有限次仍没做成（步数、刀法或校验没过） */
  | 'ATTEMPTS_EXHAUSTED'
  /** 模型没响应或生成过程出错，稍后再试还有机会 */
  | 'UNAVAILABLE'

export interface TutorMessageView {
  messageId: string
  sessionId: string
  role: TutorMessageRole
  /** Markdown 子集 + LaTeX 源文（拍板 #10） */
  text: string
  /** 孩子消息可带一张图（一条消息单张，拍板时确认）；assistant 消息恒 null */
  imageId: string | null
  /**
   * 题图的短时效签名地址（10 分钟）：客户端直接放进图片组件，过期需重新拉消息。
   * 与 S5 详情同做法——孩子端拿不到签名密钥，地址必须由服务端给。
   */
  imageUrl: string | null
  /** 「还是不会，看完整解法」按钮的固定载荷（拍板 #2），仅孩子消息为 true */
  stillStuck: boolean
  /** 孩子消息对应的在途回复快照；完成或失败后以正式消息为准。 */
  replyPartial?: { text: string; fullSolution: string }
  /** 多命中候选卡片（拍板 #3），仅 assistant 消息携带 */
  clarificationOptions?: TutorClarificationOption[]
  /** 联网查资料的来源链接；非 WEB_LOOKUP 回应没有 */
  webSources?: WebSearchSourceView[]
  /** 听写词表卡片（S13），唯一命中时携带 */
  dictationCard?: DictationCard
  /** 听写候选卡片（S13），多份同名板块时携带；孩子点选后建听写任务 */
  dictationCandidates?: DictationCandidateView[]
  /** 词条级听写确认卡片（S26）：拍照或教辅点名取词，先确认再开始 */
  dictationWordCard?: DictationWordCard
  /**
   * 完整解法（拍板 #2）：仅 stillStuck 触发后的 assistant 消息携带，Markdown 源文；
   * 同一轮只给一次、可回看。
   */
  fullSolution?: string
  /**
   * 讲解动画卡（S18）：artifact 就绪后由视图组装补上（拍板 #13）——解法消息先落先达，
   * 卡随后经轮询补在同一条消息；ABANDONED/未就绪时无此字段，旧消息无字段向后兼容。
   */
  animationCard?: TutorAnimationCard
  /** 动画尝试的真实状态；历史消息和未尝试时缺省。 */
  animationState?: 'GENERATING' | 'READY' | 'UNAVAILABLE' | 'UNKNOWN'
  /** 动画制作进度（拍板 #17）：制作中才有，结束后清空不残留。 */
  animationProgress?: TutorAnimationProgress
  /** 动画没做成的原因分类（拍板 #17）：仅 UNAVAILABLE 时带。 */
  animationFailReason?: TutorAnimationFailReason
  /** 能直接给孩子看的失败原因（S34）：目前只有「模型说这道题算不了」时带，其余失败用分类文案。 */
  animationFailDetail?: string
  /** 可朗读标记（拍板 #6/#13）：前端据此出朗读按钮，朗读文本由前端剥公式得到 */
  speakable?: boolean
  /** 本题回应意图；历史脏数据可能没有，缺省时前端按「可求完整解法」处理 */
  intent?: TutorIntent
  createdAt: string
}

export interface SendTutorMessageRequest {
  /** 图文可只发其一；stillStuck 载荷也走 text 为空的形态 */
  text?: string
  imageId?: string
  stillStuck?: boolean
}

export interface SendTutorMessageResponse {
  messageId: string
  replyStatus: TutorReplyStatus
}

export interface ListTutorMessagesResponse {
  /** 正序（无论从哪一端取页，前端拿到的都是时间正序） */
  items: TutorMessageView[]
  /** 当前是否有在途回应（轮询用）；无在途回应时为 null */
  replyStatus: TutorReplyStatus | null
  /** 本页之后还有更新的消息（配 `afterMessageId` 继续往前取） */
  nextCursor: string | null
  /** 本页之前还有更早的消息（配 `beforeMessageId` 上滑加载更早，D 步新增） */
  previousCursor: string | null
}

// --- 媒体与语音（拍板 #6）---

export interface TutorImageUploadResponse {
  imageId: string
}

export interface TutorAudioUploadResponse {
  audioId: string
}

/** ASR 转写结果：可编辑草稿，不自动发送（PRD 4.5）。 */
export interface TutorTranscriptionResponse {
  text: string
}

// --- 服务端 internal 查询（D1 防腐层；tutor 服务消费，不出网关）---

/**
 * `GET /internal/children/{childId}/mistake-search?q=&limit=`（mistake 侧随 S8 B 步新增，拍板 #7）
 * 返回**复用 `SearchMistakesResponse` 原样**（见 mistakes.ts）：S5 已带 routes/rerank/degradedReasons，
 * tutor 据此向孩子解释召回来源，检索降级不伪装成「找到了」（AC-017 纪律）。
 * 不在重复定义，此处只记契约归属。
 */

/**
 * `GET /internal/children/{childId}/insights/projection`（insight 侧随 S8 A 步新增，拍板 #8）的返回。
 * 只给有证据的薄弱点：数据不足的知识点不进 weakPoints（PRD 6.1 边界，AC-050 联验）；
 * 计数字段供小书童如实说「还需要更多作答」，不补占位数值。
 */
export interface TutorInsightProjectionResponse {
  weakPoints: {
    knowledgePointId: string
    subject: MistakeSubject
    label: string
    level: Extract<InsightLevel, 'NEEDS_IMPROVEMENT' | 'CONSOLIDATING'>
    /** 近期复习正确率（0–1）；进本列表的必有有效样本 */
    recentAccuracy: number
    sampleCount: number
  }[]
  /** 已有投影的知识点总数（含数据不足的） */
  totalKnowledgePoints: number
  /** 其中样本不足 3 次、还出不了结论的数量 */
  insufficientDataCount: number
  generatedAt: string
}
