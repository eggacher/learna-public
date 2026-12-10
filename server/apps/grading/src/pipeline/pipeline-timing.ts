/** 批改阶段耗时：仅记录关联标识与耗时，不记录作业和供应商响应。 */
import { performance } from 'node:perf_hooks'
import { logger } from '@server/log'
import { providerContext } from './provider-context'

export async function measurePipelineStage<T>(stage: string, task: () => Promise<T>): Promise<T> {
  const startedAt = performance.now()
  let outcome = 'failed'
  try {
    const result = await task()
    outcome = result === 'FAILED' ? 'failed' : result === 'SUPERSEDED' ? 'superseded' : 'completed'
    return result
  } finally {
    const context = providerContext.getStore()
    logger.info('[grading-timing]', JSON.stringify({
      reportId: context?.reportId,
      attemptNo: context?.attemptNo,
      batchIndex: context?.batchIndex,
      batchScope: context?.batchScope,
      frameCount: context?.frameCount,
      stage,
      outcome,
      elapsedMs: Math.round(performance.now() - startedAt),
    }))
  }
}
