/** 传递报告与阶段请求上下文：并发调用独立，阶段超时可中断底层 HTTP。 */
import { AsyncLocalStorage } from 'node:async_hooks'

export interface ProviderContext {
  reportId?: string
  attemptNo?: number
  stage?: string
  batchIndex?: string
  batchScope?: 'oversize' | 'within-limit'
  frameCount?: number
  retryAttempt?: number
  signal?: AbortSignal
}

export const providerContext = new AsyncLocalStorage<ProviderContext>()
