/** 裂项的文字解法与动画共用同一算核；只问知识点就选示例，带具体数字或算式时不套用。 */
import { describe, expect, it } from 'vitest'
import { selectFractionLesson } from '../src/animation/fraction-lesson'

describe('裂项知识点示例', () => {
  it('只问知识点就选示例，解法首行是示例算式', () => {
    for (const text of ['用动画讲讲分数裂项', '给我用动画讲解下初一数学裂解问题', '分数裂项是什么，用动画讲讲', '我想学裂项相消']) {
      const lesson = selectFractionLesson([text])
      expect(lesson?.problem, text).toBe('示例：计算 1/(2×3) + 1/(3×4)')
      expect(lesson?.solution.startsWith('**示例：计算 1/(2×3) + 1/(3×4)**'), text).toBe(true)
    }
  })
  it('明确算式用原式，动画请求词不进题面', () => {
    expect(selectFractionLesson(['用动画讲解 1/(2×3) + 1/(3×4)'])?.problem).toBe('1/(2×3) + 1/(3×4)')
    expect(selectFractionLesson(['计算 1/(2×3) + 1/(3×4)'])?.problem).toBe('计算 1/(2×3) + 1/(3×4)')
  })
  it('带具体数字或算式、或不是裂项时不套用示例', () => {
    for (const text of ['用动画讲解 1/2 + 1/6', '二分之一加六分之一怎么裂项', '用动画讲讲鸡兔同笼', '这道题我不知道怎么下手']) {
      expect(selectFractionLesson([text]), text).toBeNull()
    }
  })
})
