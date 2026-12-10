/** 视觉模型输出的 JSON 围栏允许外层空白，不得吞掉合法结果。 */
import { describe, expect, it, vi } from 'vitest'
import { logger } from '@server/log'
import { parseFrames, parseSubject } from '../src/pipeline/providers/vision-llm.provider'

const input = [{
  frameId: 'frame-1',
  crop: { image: Buffer.from('crop'), contentType: 'image/png' },
  page: { image: Buffer.from('page'), contentType: 'image/png' },
}]

const payload = JSON.stringify({ subject: 'MATH', frames: [{
  frameId: 'frame-1', question: '1+1=', studentAnswer: '2', result: 'CORRECT',
  explanation: '计算正确', errorReason: null, knowledgePointName: null, confidence: 0.9,
}] })

describe('视觉响应的 JSON 围栏', () => {
  it('围栏前后有空行时仍能读取学科和题目', () => {
    const output = `\n  \u0060\u0060\u0060json\n${payload}\n\u0060\u0060\u0060  \n`
    expect(parseSubject(output)).toBe('MATH')
    expect(parseFrames(output, input)).toHaveLength(1)
    expect(parseFrames(output, input)[0]?.frameId).toBe('frame-1')
  })

  it('只记录漏题、重复和未知标识的数量，不记录作业内容', () => {
    const log = vi.spyOn(logger, 'info').mockImplementation(() => {})
    try {
      const item = {
        frameId: 'frame-1', question: '1+1=', studentAnswer: '2', result: 'CORRECT',
        explanation: '计算正确', errorReason: null, knowledgePointName: null, confidence: 0.9,
      }
      const output = JSON.stringify({ frames: [item, item, { ...item, frameId: 'unknown' }] })
      const twoInputs = [...input, { ...input[0]!, frameId: 'frame-2' }]
      expect(parseFrames(output, twoInputs)).toHaveLength(1)
      const record = log.mock.calls.find((call) => call[0] === '[grading-coverage]')
      expect(JSON.parse(String(record?.[1]))).toEqual({
        expectedCount: 2, returnedCount: 3, matchedCount: 1,
        missingCount: 1, duplicateCount: 1, unknownCount: 1,
      })
      expect(String(record?.[1])).not.toContain('frame-1')
      expect(String(record?.[1])).not.toContain('1+1=')
    } finally {
      log.mockRestore()
    }
  })

  it('正文无效时仍明确失败，不猜测题目结果', () => {
    expect(() => parseFrames('  \u0060\u0060\u0060json\n{"frames":\n\u0060\u0060\u0060  ', input))
      .toThrow('输出不是 JSON')
  })
})
