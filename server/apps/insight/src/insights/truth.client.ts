/**
 * 对账用的两个「事实来源」只读客户端：review 的作答真相、mistake 的错题清单。
 *
 * 为什么要拉全量而不是查增量：事件丢了不会有任何补发信号，只能拿上游现行状态比对。
 * 任一页失败即整体判失败（返回 null）——**绝不能**拿半份清单去把样本批量作废。
 */
import { Injectable } from '@nestjs/common'
import type {
  KnowledgePointView,
  MistakeClassificationCorrectedPayload,
  ListReviewAttemptSnapshotResponse,
  MistakeEligibility,
  ReviewAttemptSnapshotRow,
} from '@learna/contracts'

/** 错题清单行：与 mistake 内部端点（家长侧列表同源）同形，对账只用到这几列。 */
export interface MistakeTruthRow {
  mistakeId: string
  knowledgePoint: KnowledgePointView | null
  eligibility: MistakeEligibility
  collectedAt: string
}

@Injectable()
export class TruthClient {
  private readonly reviewUrl = process.env.REVIEW_INTERNAL_URL ?? process.env.REVIEW_URL ?? 'http://localhost:3006'
  private readonly mistakeUrl = process.env.MISTAKE_INTERNAL_URL ?? process.env.MISTAKE_URL ?? 'http://localhost:3004'
  private readonly internalToken = process.env.INTERNAL_TOKEN ?? 'dev-internal-change-me'

  async listClassificationCorrections(childId: string): Promise<MistakeClassificationCorrectedPayload[] | null> {
    const items: MistakeClassificationCorrectedPayload[] = []
    let cursor: string | null = null
    for (let guard = 0; guard < 200; guard += 1) {
      const query: string = cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''
      const page: { items: MistakeClassificationCorrectedPayload[]; nextCursor: string | null } | null = await this.fetchJson(
        `${this.mistakeUrl}/internal/children/${encodeURIComponent(childId)}/classification-corrections${query}`,
      )
      if (!page) return null
      items.push(...page.items)
      if (!page.nextCursor) return items
      cursor = page.nextCursor
    }
    return null
  }

  /** 已判定的作答（含已作废的）：分页拉完，任一页失败返回 null。 */
  async listAttempts(childId: string, since?: string): Promise<ReviewAttemptSnapshotRow[] | null> {
    const items: ReviewAttemptSnapshotRow[] = []
    let cursor: string | null = null
    for (let guard = 0; guard < 200; guard += 1) {
      const query = new URLSearchParams({ childId, limit: '200' })
      if (since) query.set('since', since)
      if (cursor) query.set('cursor', cursor)

      const page = await this.fetchJson<ListReviewAttemptSnapshotResponse>(
        `${this.reviewUrl}/internal/review-attempts?${query.toString()}`,
      )
      if (!page) return null
      items.push(...page.items)
      if (!page.nextCursor) break
      cursor = page.nextCursor
    }
    return items
  }

  /** 有已判定作答的孩子：全量回补的遍历入口；取不到返回 null（本轮退化为本地档案）。 */
  async listChildrenWithAttempts(since?: string): Promise<string[] | null> {
    const query = since ? `?since=${encodeURIComponent(since)}` : ''
    const body = await this.fetchJson<{ childIds: string[] }>(
      `${this.reviewUrl}/internal/review-attempts/children${query}`,
    )
    return body?.childIds ?? null
  }

  /** 现行有效错题清单（不含已移出的）：分页拉完，任一页失败返回 null。 */
  async listMistakes(childId: string): Promise<MistakeTruthRow[] | null> {
    const items: MistakeTruthRow[] = []
    let cursor: string | null = null
    for (let guard = 0; guard < 200; guard += 1) {
      const query = new URLSearchParams({ limit: '100' })
      if (cursor) query.set('cursor', cursor)

      const page = await this.fetchJson<{ items: MistakeTruthRow[]; nextCursor: string | null }>(
        `${this.mistakeUrl}/internal/children/${encodeURIComponent(childId)}/mistakes?${query.toString()}`,
      )
      if (!page) return null
      items.push(...page.items)
      if (!page.nextCursor) break
      cursor = page.nextCursor
    }
    return items
  }

  /** 统一的内部读取：超时与网络错误都归一成 null，由调用方决定「跳过本轮」。 */
  private async fetchJson<T>(url: string): Promise<T | null> {
    try {
      const response = await fetch(url, {
        headers: { 'x-internal-token': this.internalToken },
        signal: AbortSignal.timeout(10_000),
      })
      if (!response.ok) return null
      return (await response.json()) as T
    } catch {
      return null
    }
  }
}
