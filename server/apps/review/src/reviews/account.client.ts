/**
 * account 内部只读客户端：取「当日已生效的每日复习上限」。
 * 走 x-internal-token（D1 通讯纪律），不查对方数据库，也不缓存——
 * 上限按日生效，缓存会把「次日生效」变成「偶发延后生效」。
 */
import { Injectable } from '@nestjs/common'

export interface EffectiveReviewLimit {
  childId: string
  reviewLimit: number
  date: string
}

/** 内部调用失败：调用方据此决定「本轮跳过」而不是「用默认值猜」。 */
export class InternalCallError extends Error {
  constructor(
    readonly target: string,
    message: string,
  ) {
    super(message)
    this.name = 'InternalCallError'
  }
}

@Injectable()
export class AccountLimitClient {
  private readonly baseUrl = process.env.ACCOUNT_INTERNAL_URL ?? process.env.ACCOUNT_URL ?? 'http://localhost:3001'

  async fetchEffectiveLimit(childId: string): Promise<EffectiveReviewLimit> {
    const url = `${this.baseUrl}/internal/children/${encodeURIComponent(childId)}/review-limit`
    let response: Response
    try {
      response = await fetch(url, {
        headers: { 'x-internal-token': internalToken() },
        signal: AbortSignal.timeout(5_000),
      })
    } catch {
      throw new InternalCallError('account', '复习上限服务暂不可用')
    }
    if (response.status === 404) {
      throw new InternalCallError('account', '孩子档案不存在')
    }
    if (!response.ok) {
      throw new InternalCallError('account', `复习上限读取失败（${response.status}）`)
    }
    return (await response.json()) as EffectiveReviewLimit
  }
}

export function internalToken(): string {
  return process.env.INTERNAL_TOKEN ?? 'dev-internal-change-me'
}
