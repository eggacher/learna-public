/** AC-003 语义归属边界：不接受模型补造坐标或忽略遗漏内容。 */
import { expect, it } from 'vitest'
import { parseBaiduCuts } from '../src/pipeline/providers/baidu-cut-response'
import { bindLayoutResponse } from '../src/pipeline/segmentation/resolve-input'
import { planPageSegmentation } from '../src/pipeline/segmentation/plan'
import captured from './fixtures/baidu-two-column-observations.json'

const cuts = parseBaiduCuts(captured.response, {
  image: Buffer.from('test'), contentType: 'image/jpeg', width: captured.width, height: captured.height,
})

it('拒绝实测模型省略每题 materialIds 的响应', () => {
  expect(() => bindLayoutResponse({ coverage: 'complete', materialIds: [], decorationIds: [],
    questions: [{ id: 'one', order: 0, role: 'question', independence: 'independent', blockIds: ['q0:e0'] }],
  }, cuts)).toThrow('内容归属响应无效')
})

it('模型声明完整但仅分配部分元素时，规划器仍拒绝', () => {
  const input = bindLayoutResponse({ coverage: 'complete', materialIds: [], decorationIds: [],
    questions: [{ id: 'one', order: 0, role: 'question', independence: 'independent',
      blockIds: ['q0:e0'], materialIds: [] }],
  }, cuts)
  const plan = planPageSegmentation(input)
  expect(plan.status).toBe('needs-review')
  if (plan.status === 'needs-review') {
    expect(plan.reasons.some((reason) => reason.startsWith('内容未归属'))).toBe(true)
  }
})

it('模型引用不存在的元素时拒绝', () => {
  expect(() => bindLayoutResponse({ coverage: 'complete', materialIds: [], decorationIds: [],
    questions: [{ id: 'one', order: 0, role: 'question', independence: 'independent',
      blockIds: ['invented'], materialIds: [] }],
  }, cuts)).toThrow('内容归属响应无效')
})
