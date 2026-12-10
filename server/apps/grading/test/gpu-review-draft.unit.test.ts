/** 密集页面的预览草稿可容纳完整题目，但仍受结构数量上限约束。 */
import { describe, expect, it } from 'vitest'
import { readDraftPlan } from '../src/grading/gpu-review-draft'

describe('GPU 预览密集题框', () => {
  const question = { label: '题目', regions: [{ x: 1, y: 1, width: 20, height: 5 }], materials: [] }

  it('接受 42 个待复核题框', () => {
    expect(readDraftPlan(Array.from({ length: 42 }, () => question))).toHaveLength(42)
  })

  it('拒绝超过预览上限的题框', () => {
    expect(() => readDraftPlan(Array.from({ length: 201 }, () => question))).toThrow('GPU_REVIEW_DRAFT_INVALID')
  })
})
