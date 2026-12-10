/**
 * 错因推断的登记口径：无批改错因 + 有作答 + 有原图，不再限定来源是拍题（2026-12-08 用户拍板 A）。
 *
 * 为什么把「拍题来源」放宽成「无批改错因」：批改判对/订正过、或判错却没给理由的题，
 * 详情页原本永远空着；它们有作答也有原图，模型看懂的往往比批改留下的多。
 * 有批改错因的题仍然以批改错因为准，不排队、不覆盖。
 *
 * 幂等：批改来源的原图是收录后异步留存的，图到位那一刻会再调一次；已有任务不重复创建。
 */
import type { Prisma } from '../generated/client'

/** 只要求用到的那两个模型委托，事务客户端与 PrismaService 都能传。 */
export type InferenceRegistrationClient = Pick<Prisma.TransactionClient, 'mistakeEntry' | 'mistakeInferenceJob'>

export async function registerErrorInferenceIfEligible(
  client: InferenceRegistrationClient,
  childId: string,
  mistakeId: string,
): Promise<void> {
  const entry = await client.mistakeEntry.findFirst({
    where: { id: mistakeId, childId },
    select: { studentAnswer: true, errorReason: true, inferredErrorStatus: true, imageStorageKey: true },
  })
  // 没有作答只能凭空编，没有原图只能猜题面：这两种都不推断。
  if (!entry || entry.errorReason !== null || !entry.imageStorageKey || entry.studentAnswer.trim() === '') {
    return
  }
  // 家长亲手删过推断结果的不再重排，否则删掉后下一轮收录或回填又写回来。
  if (entry.inferredErrorStatus === 'CLEARED') {
    return
  }
  await client.mistakeInferenceJob.upsert({
    where: { mistakeId },
    create: { mistakeId, childId, status: 'PENDING' },
    update: {},
  })
}
