/** 将军饮马知识点示例：同侧图与文字共用口径；只问知识点就选示例，带具体题设的题不冒充示例。 */
import { describe, expect, it } from 'vitest'
import { GENERAL_HORSE_EXAMPLE, selectGeneralHorseLesson } from '../src/animation/general-horse-lesson'
import { buildGeneralHorseScript, CANVAS } from '../src/animation/templates/general-horse'

describe('将军饮马知识点示例', () => {
  it('用户原话选用标注示例，A、B 与文字均在河同侧', () => {
    const lesson = selectGeneralHorseLesson(['你好，给我讲讲将军饮马的问题', ''])
    expect(lesson?.problem).toBe(GENERAL_HORSE_EXAMPLE)
    expect(lesson?.solution).toContain('A、B 都画在河的同一侧')
    expect(lesson?.solution).not.toContain('河下方画 B')
    const script = buildGeneralHorseScript(lesson!.problem, 'test')
    expect(Math.sign(CANVAS.a.y - CANVAS.riverY)).toBe(Math.sign(CANVAS.b.y - CANVAS.riverY))
    expect(script.meta.problemText).toBe(lesson?.problem)
  })
  it('只问知识点就选示例，说法不限（拍板 #15）', () => {
    for (const text of [
      '用动画给我讲解下将军饮马问题',
      '那用动画给我讲解下将军饮马？',
      '将军饮马能用动画讲吗',
      '给我讲讲将军饮马，用动画',
      '将军饮马是什么',
      '将军饮马怎么做',
      '我想了解将军饮马',
      '将军饮马的最短路径怎么找',
    ]) {
      expect(selectGeneralHorseLesson([text])?.problem, text).toBe(GENERAL_HORSE_EXAMPLE)
    }
  })
  it('带数字、点的位置条件、变式题都不套用固定示例', () => {
    for (const text of [
      '将军饮马，A距河3米，B距河4米',
      '将军饮马 A、B 在河两侧',
      '另一个三角形问题',
      '用动画讲讲将军饮马，A 距河 3 米，B 距河 4 米',
      'A、B 在河两侧，用动画讲讲',
      '将军饮马如图，求最短路程是多少',
      '将军饮马造桥问题',
      '将军饮马中 A 和 B 在河异侧',
    ]) {
      expect(selectGeneralHorseLesson([text]), text).toBeNull()
    }
  })
  it('只取最近一句有内容的题面，不回退到更早的题', () => {
    expect(selectGeneralHorseLesson(['给我讲讲将军饮马的问题', '这道题我不知道怎么下手'])).toBeNull()
    expect(selectGeneralHorseLesson(['这道题我不知道怎么下手', ''])).toBeNull()
  })
})
