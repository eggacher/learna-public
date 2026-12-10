/**
 * 裸 LaTeX 补定界符（2026-12-08 拍板 A）：只包反斜杠命令及其参数组，
 * 已带定界符的段落、转义符和括号不闭合的残缺命令一律不动。
 */
import { describe, expect, it } from 'vitest'
import { normalizeLatexDelimiters } from '../src/mistakes/latex-text'

describe('裸 LaTeX 补定界符', () => {
  it('分数命令连同参数一起包进 $…$，两侧文字不动', () => {
    expect(normalizeLatexDelimiters('(4) 2\\frac{1}{4}x=3.')).toBe('(4) 2$\\frac{1}{4}$x=3.')
  })

  it('多条命令各自成公式', () => {
    expect(normalizeLatexDelimiters('2-\\frac{1}{4}x=3；\\frac{1}{4}x=-1')).toBe(
      '2-$\\frac{1}{4}$x=3；$\\frac{1}{4}$x=-1',
    )
  })

  it('嵌套花括号整体算一条公式', () => {
    expect(normalizeLatexDelimiters('\\frac{a^{2}}{b}+1')).toBe('$\\frac{a^{2}}{b}$+1')
  })

  it('无参命令与紧跟的上下标一起包', () => {
    expect(normalizeLatexDelimiters('面积 45，\\frac{1}{2}\\pi')).toBe('面积 45，$\\frac{1}{2}$$\\pi$')
    expect(normalizeLatexDelimiters('\\pi^2')).toBe('$\\pi^2$')
  })

  it('已经带定界符的段落原样保留，不再二次包装', () => {
    expect(normalizeLatexDelimiters('$\\frac{1}{2}$ 与 \\sqrt{2}')).toBe('$\\frac{1}{2}$ 与 $\\sqrt{2}$')
    expect(normalizeLatexDelimiters('$$x=1$$')).toBe('$$x=1$$')
    expect(normalizeLatexDelimiters('\\(a+b\\)')).toBe('\\(a+b\\)')
  })

  it('转义反斜杠不当作命令', () => {
    expect(normalizeLatexDelimiters('路径 C:\\\\temp')).toBe('路径 C:\\\\temp')
  })

  it('括号不闭合的残缺命令不包装：包了 KaTeX 反而渲染成红字错误', () => {
    expect(normalizeLatexDelimiters('\\frac{1')).toBe('\\frac{1')
  })

  it('没有反斜杠的文本原样返回', () => {
    expect(normalizeLatexDelimiters('12 × 9 的积是多少？')).toBe('12 × 9 的积是多少？')
  })
})
