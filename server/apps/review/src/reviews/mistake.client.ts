/**
 * mistake 内部只读客户端：取出题所需的原题快照。
 * 建调度时先试取一次（失败不阻断——调度只依赖事件里的学科与知识点），
 * 出题时再补取：错题服务短暂不可用不该让「收录」这件事整体失败。
 */
import { Injectable } from '@nestjs/common'
import { ProblemError } from '@server/http'
import type { KnowledgePointView, MistakeClassificationCorrectedPayload, MistakeEligibility, MistakeStatus, MistakeSubject, MistakeSnapshotView } from '@learna/contracts'

/** 对账清单的一行：与家长侧列表同源，只多带分类与资格。 */
export interface MistakeListRow {
  mistakeId: string
  subject: MistakeSubject
  knowledgePoint: KnowledgePointView | null
  status: MistakeStatus
  eligibility: MistakeEligibility
  collectedAt: string
  version: number
}

export interface MistakeListPage {
  items: MistakeListRow[]
  nextCursor: string | null
}
import { internalToken } from './account.client'

@Injectable()
export class MistakeSnapshotClient {
  private readonly baseUrl = process.env.MISTAKE_INTERNAL_URL ?? process.env.MISTAKE_URL ?? 'http://localhost:3004'

  async listClassificationCorrections(childId: string): Promise<MistakeClassificationCorrectedPayload[] | null> {
    const items: MistakeClassificationCorrectedPayload[] = []
    let cursor: string | null = null
    for (let guard = 0; guard < 200; guard += 1) {
      const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''
      try {
        const response = await fetch(`${this.baseUrl}/internal/children/${encodeURIComponent(childId)}/classification-corrections${query}`, {
          headers: { 'x-internal-token': internalToken() }, signal: AbortSignal.timeout(10_000),
        })
        if (!response.ok) return null
        const page = await response.json() as { items: MistakeClassificationCorrectedPayload[]; nextCursor: string | null }
        items.push(...page.items)
        if (!page.nextCursor) return items
        cursor = page.nextCursor
      } catch {
        return null
      }
    }
    return null
  }

  /**
   * 拉全量有效错题清单（对账用）：自动翻页，任一页失败即整体判失败，
   * 让调用方「跳过本轮」而不是拿半份清单去取消调度。
   */
  async listActive(childId: string): Promise<MistakeListPage | null> {
    const items: MistakeListRow[] = []
    let cursor: string | null = null
    for (let guard = 0; guard < 100; guard += 1) {
      const url = `${this.baseUrl}/internal/children/${encodeURIComponent(childId)}/mistakes?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`
      let page: MistakeListPage
      try {
        const response = await fetch(url, {
          headers: { 'x-internal-token': internalToken() },
          signal: AbortSignal.timeout(10_000),
        })
        if (!response.ok) return null
        page = (await response.json()) as MistakeListPage
      } catch {
        return null
      }
      items.push(...page.items)
      if (!page.nextCursor) break
      cursor = page.nextCursor
    }
    return { items, nextCursor: null }
  }

  /** 带图出题只从错题服务按孩子读取，不信任客户端提供的图片地址。 */
  async fetchImage(childId: string, mistakeId: string): Promise<{ content: Buffer; contentType: string } | null> {
    const url = `${this.baseUrl}/internal/children/${encodeURIComponent(childId)}/mistakes/${encodeURIComponent(mistakeId)}/image`
    try {
      const response = await fetch(url, {
        headers: { 'x-internal-token': internalToken() },
        signal: AbortSignal.timeout(15_000),
      })
      if (!response.ok) {
        return null
      }
      const content = Buffer.from(await response.arrayBuffer())
      if (!content.length || content.length > 5_000_000) {
        return null
      }
      return { content, contentType: response.headers.get('content-type') ?? 'image/jpeg' }
    } catch {
      return null
    }
  }

  async fetchSnapshot(
    childId: string,
    mistakeId: string,
    options?: { requireAvailable: boolean },
  ): Promise<MistakeSnapshotView | null> {
    const url = `${this.baseUrl}/internal/children/${encodeURIComponent(childId)}/mistakes/${encodeURIComponent(mistakeId)}/snapshot`
    try {
      const response = await fetch(url, {
        headers: { 'x-internal-token': internalToken() },
        signal: AbortSignal.timeout(5_000),
      })
      if (response.status === 404) {
        return null
      }
      if (!response.ok) {
        throw new Error('错题快照服务响应异常')
      }
      return (await response.json()) as MistakeSnapshotView
    } catch {
      // 建调度允许稍后补取；主动练习必须区分服务不可用与错题不存在。
      if (options?.requireAvailable) {
        throw new ProblemError(503, 'REVIEW_MISTAKE_UNAVAILABLE', '暂时无法读取错题，请稍后重试')
      }
      return null
    }
  }
}
