/** 语义归属到切题规划的统一入口：先校验锚点，再检查覆盖与区域冲突。 */
import type { CutQuestion } from '../ports'
import type { PageSegmentationInput, SegmentationPlan } from './types'
import { validateAnchorOwnership } from './anchor-ownership'
import { planPageSegmentation } from './plan'

export function resolveSegmentationPlan(input: PageSegmentationInput, cuts: CutQuestion[]): SegmentationPlan {
  const reasons = validateAnchorOwnership(input, cuts)
  const plan = planPageSegmentation(input)
  if (plan.status === 'needs-review') {
    reasons.push(...plan.reasons)
  }
  if (reasons.length > 0) {
    return { status: 'needs-review', source: input, reasons: [...new Set(reasons)] }
  }
  return plan
}
