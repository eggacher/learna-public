/** 正式切题转换保留多区域及材料，并排除例题，不回退粗框冒充完成。 */
import { expect, it } from 'vitest'
import { cutsFromPlan } from '../src/pipeline/segmentation/select-cuts'
const box = { x: 1, y: 1, width: 20, height: 10 }
const page = { image: Buffer.from('page'), contentType: 'image/jpeg' }
it('正文与共同材料进入同一题，例题不参与批改', () => {
  const cuts = cutsFromPlan({ status: 'ready', materials: [{ id: 'm', kind: 'material', box }],
    examples: [{ id: 'example', regions: [box], materialIds: [] }],
    questions: [{ id: 'q', regions: [box, { ...box, y: 30 }], materialIds: ['m'] }],
  }, page)
  expect(cuts).toHaveLength(1)
  expect(cuts[0]!.contentRegions).toEqual({ regions: [box, { ...box, y: 30 }], materials: [box] })
})
it('待确认规划禁止进入确定判题', () => {
  expect(() => cutsFromPlan({ status: 'needs-review', reasons: ['归属冲突'], source: { coverage: 'unknown', blocks: [], candidates: [] } }, page))
    .toThrow('切题归属待确认')
})
