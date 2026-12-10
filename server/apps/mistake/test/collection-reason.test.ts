/** 当前批改与主动巩固分离；不允许未确认作答绕过资格检查。 */
import { expect, it } from 'vitest'
import { canCollectForReason, validateCollectionReason } from '../src/mistakes/collection-reason'
const correct = { result: 'CORRECT', appealStatus: 'NONE', canCollect: false }
it('正确题只有明确主动收录原因才允许', () => {
  expect(canCollectForReason(correct, 'WRONG')).toBe(false)
  expect(canCollectForReason(correct, 'CORRECTED')).toBe(true)
})
it('正在申诉和待确认不能绕过校验', () => {
  expect(canCollectForReason({ ...correct, appealStatus: 'APPEALING' }, 'CORRECTED')).toBe(false)
  expect(canCollectForReason({ ...correct, result: 'UNDETERMINED' }, 'PRACTICE')).toBe(false)
})
it('原因必须使用明确枚举', () => {
  expect(validateCollectionReason(undefined)).toBe('WRONG')
  expect(() => validateCollectionReason('random')).toThrow()
})
