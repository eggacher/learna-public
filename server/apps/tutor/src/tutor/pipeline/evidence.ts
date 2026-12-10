/**
 * 证据形状：检索与学情的「这次查到了什么」。
 *
 * 为什么把状态显式建模而不是用空数组表达：0 命中、检索降级、服务不可用
 * 是三件不同的事（S5 R 规则 + PRD 6.1 证据边界），话术必须分开说。
 */
import type { MistakeSubject } from '@learna/contracts'

export type RetrievalStatus = 'HIT' | 'MULTI' | 'NONE' | 'DEGRADED' | 'UNAVAILABLE'

export interface RetrievalHit {
  mistakeId: string
  question: string
  knowledgePointLabel: string
}

export interface RetrievalEvidence {
  status: RetrievalStatus
  query: string
  hits: RetrievalHit[]
  /**
   * 索引没建全（PARTIAL/UNAVAILABLE）或检索降级：即便有命中，也可能漏了别的题。
   * 单独标记，让话术说「可能不全」而不是假装完整（拍板 #11）。
   */
  mayBeIncomplete?: boolean
}

export type ProjectionStatus = 'OK' | 'INSUFFICIENT' | 'UNAVAILABLE'

/** 教辅证据（S13 C 步）：四态对应四种话术（D5 白话版），不把「服务挂了」谎报「没资料」。 */
export type MaterialStatus = 'HIT' | 'NONE' | 'DEGRADED' | 'UNAVAILABLE'

export interface MaterialHit {
  entryId: string
  materialId: string
  sectionLabel: string
  kind: string
  excerpt: string
}

export interface MaterialEvidence {
  status: MaterialStatus
  query: string
  hits: MaterialHit[]
  /** 索引没建全（PARTIAL）或降级：命中也可能漏了别的条目，话术要说「可能不全」。 */
  mayBeIncomplete?: boolean
}

/**
 * 联网搜索证据（2026-12-07，WEB_LOOKUP 意图）：孩子要查课外资料、做手抄报、要出处时才取。
 * 与错题/教辅证据并列的第三个来源，但性质不同——内容来自公网，不是孩子自己的数据：
 * - 片段是「材料」不是「结论」，模型要基于它组织回答并带来源，不得把摘要当定论；
 * - 来源链接要回传给孩子端展示（契约里的 sources），方便家长核对；
 * - 搜索服务没配置、不可用、0 结果分别成态，话术必须分开，不把「没配」说成「没查到」。
 */
export type WebSearchStatus = 'HIT' | 'NONE' | 'UNAVAILABLE' | 'NOT_CONFIGURED'

export interface WebSearchHit {
  title: string
  url: string
  /** 搜索服务给的摘要或正文片段；可能为空（只拿到标题和链接） */
  snippet: string
  /** 来源网站名，如「百度百科」「央广网」 */
  siteName: string
  /** 搜索服务是否提示结果被安全过滤过：要如实说「有些结果没显示」 */
  filtered?: boolean
}

export interface WebSearchEvidence {
  status: WebSearchStatus
  /** 实际发给搜索服务的查询词：分档器已纠正同音错字，界面要展示它让孩子看到正确写法 */
  query: string
  hits: WebSearchHit[]
}

export interface ProjectionEvidence {
  status: ProjectionStatus
  weakPoints: {
    label: string
    subject: MistakeSubject
    level: 'NEEDS_IMPROVEMENT' | 'CONSOLIDATING'
    recentAccuracy: number
    sampleCount: number
  }[]
  /** 全库知识点数（含还没出结论的） */
  totalKnowledgePoints: number
  /** 样本不足、还出不了结论的知识点数 */
  insufficientDataCount: number
}
