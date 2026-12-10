/** 长时间分批批改时续期领取权，进程退出后仍可按超时恢复。 */
import type { PrismaService } from '../prisma/prisma.module'
import { loggableMessageOf, logger } from '@server/log'
import type { Claim } from './report-worker.service'

export async function withClaimHeartbeat<T>(
  prisma: PrismaService,
  claim: Claim,
  claimTtlMs: number,
  task: () => Promise<T>,
): Promise<T> {
  let renewal: Promise<void> | null = null
  const timer = setInterval(() => {
    if (renewal) {
      return
    }
    // 只续自己的当前尝试；若领取权已被接管，绝不能把新领取时间覆盖回去。
    renewal = prisma.gradingReport.updateMany({
      where: { id: claim.reportId, childId: claim.childId, status: 'PROCESSING',
        claimOwner: claim.owner, attemptCount: claim.attemptNo },
      data: { claimedAt: new Date() },
    }).then(() => undefined).catch((error: unknown) => {
      logger.error('[grading] 领取续期失败', error instanceof Error ? loggableMessageOf(error) : '未知错误')
    }).finally(() => {
      renewal = null
    })
  }, Math.max(10, Math.floor(claimTtlMs / 3)))
  try {
    return await task()
  } finally {
    clearInterval(timer)
    if (renewal) {
      await renewal
    }
  }
}
