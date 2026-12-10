/** AC-003 切题结构回归：合成归属数据仅验证规划，不代表 OCR 质量。 */
import { describe, expect, it } from 'vitest'
import { planPageSegmentation } from '../src/pipeline/segmentation/plan'
import type { PageSegmentationInput } from '../src/pipeline/segmentation/types'

function twoColumnPage(): PageSegmentationInput {
  return {
    coverage: 'complete',
    blocks: Array.from({ length: 8 }, (_, index) => ({
      id: `block-${index}`, kind: 'content',
      box: { x: index < 4 ? 2 : 52, y: 10 + (index % 4) * 20, width: 44, height: 18 },
    })),
    candidates: Array.from({ length: 8 }, (_, index) => ({
      id: `q-${index}`, order: index, role: 'question', independence: 'independent',
      blockIds: [`block-${index}`], materialIds: [],
    })),
  }
}

describe('AC-003 通用切题规划', () => {
  it('左右栏八题按栏阅读，不混成两个通栏框', () => {
    const input = twoColumnPage()
    input.candidates.reverse()
    const plan = planPageSegmentation(input)
    expect(plan.status).toBe('ready')
    if (plan.status !== 'ready') {
      throw new Error(plan.reasons.join(','))
    }
    expect(plan.questions.map((question) => question.id)).toEqual(
      Array.from({ length: 8 }, (_, index) => `q-${index}`),
    )
    expect(plan.questions[0]!.regions).toEqual([input.blocks[0]!.box])
  })

  it('共同材料关联所有子问，例题单独保留', () => {
    const input = twoColumnPage()
    input.blocks.push({ id: 'stem', kind: 'material', box: { x: 0, y: 0, width: 100, height: 8 } })
    for (const candidate of input.candidates) {
      candidate.materialIds.push('stem')
    }
    input.candidates[0]!.role = 'example'
    const plan = planPageSegmentation(input)
    expect(plan.status).toBe('ready')
    if (plan.status === 'ready') {
      expect(plan.questions).toHaveLength(7)
      expect(plan.examples).toHaveLength(1)
      expect(plan.questions.every((question) => question.materialIds.includes('stem'))).toBe(true)
    }
  })

  it('依附填空和跨栏作答保留为同一题的多个区域', () => {
    const input = twoColumnPage()
    input.candidates[4]!.parentId = 'q-0'
    input.candidates[4]!.independence = 'dependent'
    const plan = planPageSegmentation(input)
    expect(plan.status).toBe('ready')
    if (plan.status === 'ready') {
      expect(plan.questions).toHaveLength(7)
      expect(plan.questions[0]!.regions).toEqual([input.blocks[0]!.box, input.blocks[4]!.box])
    }
  })

  const invalidCases: [string, (input: PageSegmentationInput) => void][] = [
    ['覆盖不明', (input) => {
      input.coverage = 'unknown'
    }],
    ['独立性不明', (input) => {
      input.candidates[0]!.independence = 'unknown'
    }],
    ['内容漏分', (input) => {
      input.candidates.pop()
    }],
    ['重复归属', (input) => {
      input.candidates[1]!.blockIds.push('block-0')
    }],
    ['框越界', (input) => {
      input.blocks[0]!.box.width = 101
    }],
    ['框非有限数', (input) => {
      input.blocks[0]!.box.y = NaN
    }],
    ['引用不存在', (input) => {
      input.candidates[0]!.materialIds.push('missing')
    }],
    ['父题不存在', (input) => {
      input.candidates[0]!.parentId = 'missing'
    }],
    ['题目层级成环', (input) => {
      input.candidates[0]!.parentId = 'q-0'
    }],
    ['阅读序冲突', (input) => {
      input.candidates[0]!.order = 1
    }],
    ['跨题区域重叠', (input) => {
      input.blocks[0]!.box.height = 30
    }],
  ]
  it.each(invalidCases)('%s 时保留完整输入等待确认', (_name, invalidate) => {
    const input = twoColumnPage()
    invalidate(input)
    const plan = planPageSegmentation(input)
    expect(plan.status).toBe('needs-review')
    if (plan.status === 'needs-review') {
      expect(plan.source).toBe(input)
      expect(plan.reasons.length).toBeGreaterThan(0)
    }
  })
})
