/** 整页大题号断档不能被当成完整批改。 */
import { expect, it } from 'vitest'
import { missingMajorNumbers } from '../src/pipeline/segmentation/coverage-gaps'
import type { CutQuestion } from '../src/pipeline/ports'
function page(numbers: number[]): CutQuestion[] {
  return numbers.map((number, index) => ({ image: Buffer.from('test'), contentType: 'image/jpeg',
    box: { x: 0, y: index * 10, width: 40, height: 8 }, observation: {
      id: `q${index}`, source: 'baidu-paper-cut', sourceType: '0', confidence: 1, issues: [],
      elements: [{ id: `e${index}`, sourceType: '0', confidence: 1, box: null,
        words: [{ id: `w${index}`, text: `${number}.题目`, writing: 'print', box: { x: 1, y: index * 10, width: 20, height: 2 } }] }],
    },
  }))
}
it('10至16漏14时返回缺失题号', () => {
  expect(missingMajorNumbers(page([10, 11, 12, 13, 15, 16]))).toEqual([14])
})
it('页码起始不为1时不虚构缺题', () => {
  expect(missingMajorNumbers(page([10, 11, 12]))).toEqual([])
})
it('没有足够锚点时不推断范围', () => {
  expect(missingMajorNumbers(page([10, 16]))).toEqual([])
})
