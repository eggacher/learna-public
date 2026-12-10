/** 增量 JSON 和公式边界：只能显示可解释的完整句段。 */
import { describe, expect, it } from 'vitest'
import { completeSegments, readPartialOutput } from '../src/tutor/pipeline/providers/streamed-output'

describe('流式解惑正文', () => {
  it('逐字节截断 JSON 时只读顶层字段并正确处理转义', () => {
    const json = JSON.stringify({ text: '先看 $1/2$。再看。', fullSolution: '步骤一：算 $x+1$。' })
    for (let index = 0; index <= json.length; index++) {
      const partial = readPartialOutput(json.slice(0, index))
      expect('先看 $1/2$。再看。'.startsWith(partial.text ?? '')).toBe(true)
      expect('步骤一：算 $x+1$。'.startsWith(partial.fullSolution ?? '')).toBe(true)
    }
    expect(readPartialOutput(json).fullSolution).toBe('步骤一：算 $x+1$。')
  })

  it('未闭合公式不输出，闭合后才输出完整句子', () => {
    expect(completeSegments('先看第一步。再算 $1+2。')).toBe('先看第一步。')
    expect(completeSegments('先看第一步。再算 $1+2$。')).toBe('先看第一步。再算 $1+2$。')
    expect(completeSegments('先看 \\[1+2。')).toBe('')
  })
})
