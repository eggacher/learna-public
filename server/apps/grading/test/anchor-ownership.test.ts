/** 独立计算题的语义归属不能混题或左右交错排序。 */
import { expect, it } from 'vitest'
import { validateAnchorOwnership } from '../src/pipeline/segmentation/anchor-ownership'
import { parseBaiduCuts } from '../src/pipeline/providers/baidu-cut-response'
import type { PageSegmentationInput } from '../src/pipeline/segmentation/types'
import captured from './fixtures/baidu-two-column-observations.json'
const cuts = parseBaiduCuts(captured.response, { image: Buffer.from('test'), contentType: 'image/jpeg', width: captured.width, height: captured.height })
const anchorElements = ['q1:e0','q1:e4','q1:e9','q1:e11','q0:e1','q1:e1','q1:e5','q1:e10']
function input(): PageSegmentationInput {
  return { coverage: 'unknown', blocks: [], candidates: anchorElements.map((id, index) => ({
    id: `q-${index}`, order: index, role: 'question', independence: 'independent', blockIds: [id], materialIds: [],
  })) }
}
it('按左右栏小题排序的归属通过锚点检查', () => {
  expect(validateAnchorOwnership(input(), cuts)).toEqual([])
})
it('左右交错的模型输出被拒绝', () => {
  const page = input()
  page.candidates[1]!.order = 5
  expect(validateAnchorOwnership(page, cuts)).toContain('题目阅读序与候选分栏顺序冲突')
})
it('两个小题合在同一题时拒绝', () => {
  const page = input()
  page.candidates[0]!.blockIds.push(...page.candidates[1]!.blockIds)
  page.candidates.splice(1, 1)
  expect(validateAnchorOwnership(page, cuts).some((reason) => reason.startsWith('多个小题锚点混入同题'))).toBe(true)
})
