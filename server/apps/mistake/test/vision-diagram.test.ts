/** 拍题识别不能把格式错误的含图标记当成无图。 */
import { describe, expect, it } from 'vitest'
import { parseRecognized } from '../src/mistakes/providers/vision-recognizer'

describe('拍题识别的含图标记', () => {
  it('分别保留模型给出的有图和无图', () => {
    expect(parseRecognized(JSON.stringify({ question: '题目', hasDiagram: true })).hasDiagram).toBe(true)
    expect(parseRecognized(JSON.stringify({ question: '题目', hasDiagram: false })).hasDiagram).toBe(false)
  })

  it('缺失或类型错误时拒绝识别结果，不伪装为无图', () => {
    expect(() => parseRecognized(JSON.stringify({ question: '题目' }))).toThrow()
    expect(() => parseRecognized(JSON.stringify({ question: '题目', hasDiagram: 'false' }))).toThrow()
  })
})
