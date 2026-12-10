/** AC-016 正负行程题的分类节点必须能被严格分类器接受。 */
import { expect, it } from 'vitest'
import { toClassification } from '../src/mistakes/providers/llm-classifier'

it('绝对值的实际应用是已有分类，而非模型自造节点', () => {
  expect(toClassification(JSON.stringify({ path: 'MATH/数与代数/有理数/绝对值的实际应用' })))
    .toMatchObject({ subject: 'MATH', label: '绝对值的实际应用' })
})
