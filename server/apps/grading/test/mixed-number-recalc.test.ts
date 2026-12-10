/** 带分数不能被截取部分算式后错误覆盖视觉判定。 */
import { expect, it } from 'vitest'
import { recalcVerdict } from '../src/pipeline/math-recalc'
it('截图中的带分数题不适用简易复算器', () => {
  expect(recalcVerdict('(-102又1/6)-(-96又1/2)+54又2/3+(-48又3/4)', '1/3')).toBeNull()
})
