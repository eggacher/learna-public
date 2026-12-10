/**
 * 通用道没做成的归类（S18 拍板 #17）：工具只说自己卡在哪一环，原因分类集中在这里定一次。
 *
 * 按读到的条件这种演示本身就不成立（比如面积不等），和条件没问题但这次没做出来，
 * 对孩子是两件事：前者换别的题，后者可以再问一次。
 */
import type { TutorAnimationFailReason } from '@learna/contracts'

/** REQUEST：读题读出的条件本身做不成；PLAN / EXECUTION：条件没问题，是这次没做出来。 */
export type GeneralFailureStage = 'REQUEST' | 'PLAN' | 'EXECUTION'

export const FAIL_REASON_BY_STAGE: Record<GeneralFailureStage, TutorAnimationFailReason> = {
  REQUEST: 'NOT_SUPPORTED',
  PLAN: 'ATTEMPTS_EXHAUSTED',
  EXECUTION: 'ATTEMPTS_EXHAUSTED',
}
