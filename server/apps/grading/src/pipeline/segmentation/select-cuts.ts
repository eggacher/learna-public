/** 将校验后的规划转换为正式切题；待确认时保留原始框并阻止自动给出确定判定。 */
import type { CutQuestion } from '../ports'
import type { SegmentationPlan } from './types'
import type { FrameRegions } from './frame-regions'
import { GradingProviderError } from '../ports'

export interface ResolvedCut extends CutQuestion {
  contentRegions?: FrameRegions
}
export function cutsFromPlan(plan: SegmentationPlan, page: { image: Buffer; contentType: string }): ResolvedCut[] {
  if (plan.status !== 'ready') {
    throw new GradingProviderError('BAD_RESPONSE', 'layout', '切题归属待确认')
  }
  const materials = new Map(plan.materials.map((material) => [material.id, material.box]))
  return plan.questions.map((question) => {
    const box = question.regions[0]
    if (!box) {
      throw new GradingProviderError('BAD_RESPONSE', 'layout', '独立题缺少正文区域')
    }
    const shared = question.materialIds.map((id) => {
      const material = materials.get(id)
      if (!material) {
        throw new GradingProviderError('BAD_RESPONSE', 'layout', '共同材料不存在')
      }
      return material
    })
    // bbox 仅为兼容旧客户端的首区域，完整正文与材料必须随题保存。
    return { ...page, box, contentRegions: { regions: question.regions, materials: shared } }
  })
}
