/** 校验语义归属与检测题号是否一致，拦截将相邻小题或左右栏混入同题的结果。 */
import type { CutQuestion } from '../ports'
import type { PageSegmentationInput } from './types'
import { auditObservedLayout } from './layout-audit'

export function validateAnchorOwnership(input: PageSegmentationInput, cuts: CutQuestion[]): string[] {
  const audit = auditObservedLayout(cuts)
  const ownerByBlock = new Map<string, string>()
  const reasons = new Set<string>()
  for (const candidate of input.candidates) {
    for (const id of candidate.blockIds) {
      ownerByBlock.set(id, candidate.id)
    }
  }
  const candidateById = new Map(input.candidates.map((candidate) => [candidate.id, candidate]))
  const anchorOwners: string[] = []
  const seenOwners = new Set<string>()
  for (const column of audit.columns) {
    for (const wordId of column.anchorIds) {
      const elementId = wordId.replace(/:w\d+$/, '')
      const owner = ownerByBlock.get(elementId)
      if (!owner) {
        reasons.add(`题号所在内容未分配：${wordId}`)
        continue
      }
      const candidate = candidateById.get(owner)
      if (candidate?.role !== 'question') {
        reasons.add(`独立题号被分配为例题：${wordId}`)
      }
      // 一个元素可能包含多个题号，需要更细检测，不能让模型靠一个 ID 声称完成拆题。
      if (seenOwners.has(owner)) {
        reasons.add(`多个小题锚点混入同题：${owner}`)
      }
      seenOwners.add(owner)
      anchorOwners.push(owner)
    }
  }
  const orders = anchorOwners.map((owner) => candidateById.get(owner)?.order ?? -1)
  if (orders.some((order, index) => index > 0 && order <= orders[index - 1]!)) {
    reasons.add('题目阅读序与候选分栏顺序冲突')
  }
  return [...reasons]
}
