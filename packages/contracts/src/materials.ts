/**
 * S13 教辅资料录入与检索的共享类型；运行时校验由 material 服务负责。
 * 术语与聚合边界见 ADR-0003 / DDD：资料（Material）是录入聚合根，
 * 板块（Section）是资料原文的结构锚（听写精确过滤靠它），条目（Entry）是
 * 最小检索单元，kind 决定条目的 payload 形态与能否进听写词表。
 */

/** 资料/文件状态机：QUEUED → PROCESSING → DRAFT → CONFIRMED；任一步失败落 FAILED。 */
export type MaterialStatus = 'QUEUED' | 'PROCESSING' | 'DRAFT' | 'CONFIRMED' | 'FAILED'

/** 录入来源：拍照 / PDF（数字或扫描）/ Word / 纯文本。 */
export type MaterialSourceType = 'PHOTO' | 'PDF' | 'WORD' | 'TEXT'

/** 学科：教辅是多学科通用模型，不复用错题的 MistakeSubject（那棵树绑死英语数学）。 */
export type MaterialSubject = 'CHINESE' | 'MATH' | 'ENGLISH' | 'UNKNOWN'

/**
 * 条目类型（首版五类，2026-11-10 拍板）。
 * WORD/PHRASE/SENTENCE/POINT 可进听写词表（「板块 + 类型」两级过滤）；
 * PASSAGE 是篇章（好开头/好段落/完整范文），只服务解惑检索，听写不用它。
 */
export type MaterialEntryKind = 'WORD' | 'PHRASE' | 'SENTENCE' | 'POINT' | 'PASSAGE'

export interface MaterialWordPayload {
  word: string
  meaning: string
  /** 例句可选：知识清单里部分单词带搭配例句 */
  sentence?: string
}

export interface MaterialPhrasePayload {
  phrase: string
  meaning: string
}

export interface MaterialSentencePayload {
  sentence: string
  translation: string
}

export interface MaterialPointPayload {
  heading: string
  /** 要点逐条；语法/语音讲解按条拆开存 */
  points: string[]
}

/** 篇章：整段/整篇一条（好开头、好段落、完整范文），向量按段落切块派生。 */
export interface MaterialPassagePayload {
  title: string
  content: string
  /** 老师简评/写作技巧提示，可选 */
  comment?: string
}

export type MaterialEntryPayload =
  | { kind: 'WORD'; data: MaterialWordPayload }
  | { kind: 'PHRASE'; data: MaterialPhrasePayload }
  | { kind: 'SENTENCE'; data: MaterialSentencePayload }
  | { kind: 'POINT'; data: MaterialPointPayload }
  | { kind: 'PASSAGE'; data: MaterialPassagePayload }

/** 列表项：资料库页一行。标题只是列表标签（自动生成可改），不是检索键。 */
export interface MaterialSummary {
  id: string
  childId: string
  title: string
  subject: MaterialSubject
  sourceType: MaterialSourceType
  status: MaterialStatus
  /** 解析失败/解析中的可读原因（FAILED 时必填） */
  failureCode?: string
  sectionCount: number
  entryCount: number
  createdAt: string
  updatedAt: string
}

export interface MaterialEntryView {
  id: string
  sectionId: string
  kind: MaterialEntryKind
  payload: MaterialEntryPayload['data']
  order: number
}

export interface MaterialSectionView {
  id: string
  label: string
  order: number
  entries: MaterialEntryView[]
}

/** 详情：确认页与详情页共用。DRAFT 态才可修改条目，CONFIRMED 后冻结。 */
export interface MaterialDetail {
  id: string
  childId: string
  title: string
  subject: MaterialSubject
  sourceType: MaterialSourceType
  status: MaterialStatus
  failureCode?: string
  /** 详情页/确认页回看原图用；短时效签名地址，过期重取详情换新地址 */
  files: { id: string; fileType: string; pageCount: number | null; fileUrl?: string }[]
  sections: MaterialSectionView[]
  createdAt: string
  updatedAt: string
}

/** 批量上传响应：一次上传 N 个文件生成 N 份资料（每文件一份，独立解析独立确认）。 */
export interface MaterialUploadResponse {
  /** duplicate=true：同一文件已录入过，本项指向已有资料，未建新行（幂等语义，避免重复抽取与检索引用重复） */
  materials: { id: string; title: string; status: MaterialStatus; duplicate?: boolean }[]
}

/** 检索命中：供 tutor 解惑引用与听写词表回查。 */
export interface MaterialSearchHit {
  entryId: string
  materialId: string
  sectionId: string
  sectionLabel: string
  kind: MaterialEntryKind
  /** 拼好的可读文本（词 + 释义 / 篇章段落），直接用于引用展示与向量比对 */
  excerpt: string
  /** 语义检索相似度（精确过滤路径无向量分，为 null） */
  score?: number | null
}

export interface MaterialSearchResponse {
  hits: MaterialSearchHit[]
  /** 本次真实走过的路：semantic（向量）/ exact（板块+类型精确过滤），供话术解释来源 */
  routes: ('semantic' | 'exact')[]
  indexStatus: 'READY' | 'PARTIAL' | 'UNAVAILABLE'
  degradedReasons: string[]
}

/** 听写候选（D 步）：同名板块可能跨多份资料（七上/七下都有 Unit 4），按确认时间倒序。 */
export interface DictationCandidate {
  materialId: string
  materialTitle: string
  sectionId: string
  sectionLabel: string
  entryCount: number
  confirmedAt: string
}

export interface DictationCandidatesResponse {
  query: string
  /** MIXED=未指定类型的混排口径（S14，与词表一致）：候选含任一可听写词条即可。 */
  kind: MaterialEntryKind | 'MIXED'
  candidates: DictationCandidate[]
}

/** 听写词表（完备，非 top-K 截断）：听写漏词是事故级错误，词表必须全量。 */
/** 可听写的三类（S14）：词条有明确「照着写出来」的目标文本；POINT/PASSAGE 不是听写材料。 */
export type DictatableKind = 'WORD' | 'PHRASE' | 'SENTENCE'

export interface DictationWord {
  entryId: string
  word: string
  meaning: string
  /** S14 词句混排：每条自带类型（旧快照缺省继承顶层 kind）。 */
  kind?: DictatableKind
}

export interface DictationWordlistResponse {
  sectionId: string
  sectionLabel: string
  materialId: string
  materialTitle: string
  /** MIXED=未指定类型的混排词表（S14 默认形态）。 */
  kind: MaterialEntryKind | 'MIXED'
  words: DictationWord[]
}

/**
 * 词条级听写命中（S26）：孩子点名要听写某个词时按词条取，不要求先说板块。
 * 词条跨资料去重后一条只出一次，出处取最近确认的那份资料。
 */
export interface DictationWordHit {
  entryId: string
  materialId: string
  materialTitle: string
  sectionId: string
  sectionLabel: string
  word: string
  meaning: string
  kind?: DictatableKind
}

/** 内部「按词条检索」返回（S26）：精确 + 关键词匹配，不走向量 top-K。 */
export interface DictationWordsResponse {
  query: string
  /** MIXED=未指定类型的混排口径（与词表一致）。 */
  kind: MaterialEntryKind | 'MIXED'
  words: DictationWordHit[]
}
