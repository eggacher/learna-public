/**
 * AI 推断错因的人工清除（仅内部令牌）。
 *
 * 推断可能出错，错了要能撤掉：清空推断两栏、把题目标成 CLEARED，
 * 之后收录与回填都不再为它排推断任务——否则家长刚删掉，下一轮回填又写回来。
 * 只动推断字段，批改错因、索引、复习调度一概不碰。
 */
import { Injectable } from '@nestjs/common'
import { logger } from '@server/log'
import { PrismaService } from '../prisma/prisma.module'

export interface ClearInferenceResult {
  cleared: boolean
  /** 这道题本来就没有推断结果：重复清除或从未推断过，都返回 false */
  reason: 'CLEARED' | 'NOTHING_TO_CLEAR' | 'NOT_FOUND'
}

@Injectable()
export class ErrorInferenceAdminService {
  constructor(private readonly prisma: PrismaService) {}

  /** 读取推断任务状态：运维接口返回给调用方，便于确认「跑完了还是被跳过」。 */
  async jobOf(mistakeId: string): Promise<{ status: string; attempts: number; errorCode: string | null } | null> {
    return this.prisma.mistakeInferenceJob.findUnique({
      where: { mistakeId },
      select: { status: true, attempts: true, errorCode: true },
    })
  }

  async clear(mistakeId: string): Promise<ClearInferenceResult> {
    const result = await this.prisma.$transaction(async (transaction) => {
      const entry = await transaction.mistakeEntry.findUnique({
        where: { id: mistakeId },
        select: { inferredErrorReason: true, inferredErrorType: true },
      })
      if (!entry) {
        return { cleared: false, reason: 'NOT_FOUND' as const }
      }
      // 任务一并标成 CLEARED：即便此刻有 worker 正在跑，写回时的领取校验也会失败。
      await transaction.mistakeInferenceJob.updateMany({
        where: { mistakeId },
        data: { status: 'CLEARED', errorCode: null, nextAt: null, claimedAt: null, claimOwner: null },
      })
      await transaction.mistakeEntry.update({
        where: { id: mistakeId },
        data: {
          inferredErrorReason: null,
          inferredErrorType: null,
          inferredErrorStatus: 'CLEARED',
        },
      })
      if (!entry.inferredErrorReason && !entry.inferredErrorType) {
        return { cleared: false, reason: 'NOTHING_TO_CLEAR' as const }
      }
      return { cleared: true, reason: 'CLEARED' as const }
    })
    logger.info('[mistake] 清除推断错因', mistakeId, result.reason)
    return result
  }
}
