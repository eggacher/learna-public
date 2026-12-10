/** S30：出题提示词以原题为主（先分析结构、再变题），知识点的措辞随是否识别而变。 */
import { describe, expect, it } from 'vitest'
import { buildTextPrompt } from '../src/reviews/providers/text-prompt'

const baseInput = {
  sourceQuestion: '在有理数 3.14, -1/2, 0, -104 中，负分数的个数是（ ）',
  sourceStudentAnswer: '2',
  sourceExplanation: '负分数既要小于 0，又要是分数。',
  subject: 'MATH',
  knowledgePointPath: null,
  gradeLevel: 'JUNIOR_7_9',
}

describe('出题提示词 > 有原题', () => {
  it('要求先分析再变题，并带上原题与孩子的答案', () => {
    const prompt = buildTextPrompt(baseInput)
    expect(prompt).toContain('第一步，分析原题')
    expect(prompt).toContain('第二步，按同样的结构出一道新题')
    expect(prompt).toContain('换情境、换数值')
    expect(prompt).toContain('难度相当')
    expect(prompt).toContain(baseInput.sourceQuestion)
    expect(prompt).toContain('孩子当时的答案：2')
  })

  it('没有知识点时说明「未识别，完全按原题判断」，不阻断出题', () => {
    expect(buildTextPrompt(baseInput)).toContain('知识点：未识别，完全按原题判断')
  })

  it('有知识点时只作参考，不再写成「围绕知识点出题」', () => {
    const prompt = buildTextPrompt({ ...baseInput, knowledgePointPath: 'MATH/数与代数/有理数/有理数的分类' })
    expect(prompt).toContain('已识别的知识点（仅作参考）')
    expect(prompt).not.toContain('请围绕「主要复习知识点」出一道新题')
  })

  it('输出契约里带 analysis，且五个必需字段不变', () => {
    const prompt = buildTextPrompt(baseInput)
    expect(prompt).toContain('"analysis"')
    for (const field of ['question', 'standardAnswer', 'judgeable', 'hint', 'explanation']) {
      expect(prompt).toContain(`"${field}"`)
    }
  })
})

describe('出题提示词 > 无原题', () => {
  it('退回按知识点出题，不要求写 analysis', () => {
    const prompt = buildTextPrompt({ ...baseInput, sourceQuestion: null })
    expect(prompt).toContain('请围绕「主要复习知识点」出一道新题')
    expect(prompt).not.toContain('第一步，分析原题')
    expect(prompt).not.toContain('"analysis"')
  })
})
