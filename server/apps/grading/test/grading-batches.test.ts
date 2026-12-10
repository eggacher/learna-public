/** 大页按批判题并合并结果；批次失败不能伪装成完整报告。 */
import { describe, expect, it } from 'vitest'
import { runGrading } from '../src/pipeline/pipeline-stages'
import { GradingProviderError } from '../src/pipeline/ports'
import { fakeStages, options } from './pipeline-fixtures'

const page = { image: Buffer.from('page'), contentType: 'image/png' }
const frames = Array.from({ length: 81 }, (_, index) => ({
  frameId: `frame-${index}`,
  crop: page,
}))

describe('自动分批判题', () => {
  it('超过 40 题依次判题并按原顺序合并', async () => {
    const calls: string[][] = []
    const stages = fakeStages({ grader: {
      async grade(input) {
        calls.push(input.frames.map((frame) => frame.frameId))
        return { subject: 'MATH', frames: input.frames.map((frame) => ({
          frameId: frame.frameId, question: '题目', studentAnswer: '答案', result: 'CORRECT' as const,
          explanation: '解析', errorReason: null, knowledgePointName: null, confidence: 0.99,
        })) }
      },
    } })
    const result = await runGrading(stages, { subject: null, frames, page })
    expect(calls.map((call) => call.length)).toEqual([...Array.from({ length: 20 }, () => 4), 1])
    expect(result.frames.map((frame) => frame.result.frameId)).toEqual(frames.map((frame) => frame.frameId))
    expect(result.subject).toBe('MATH')
  })

  it('隔离实验可指定批次大小，结果仍按输入顺序合并', async () => {
    const calls: number[] = []
    const stages = fakeStages({ grader: {
      async grade(input) {
        calls.push(input.frames.length)
        return { subject: 'MATH', frames: input.frames.map((frame) => ({
          frameId: frame.frameId, question: '', studentAnswer: '', result: 'CORRECT' as const,
          explanation: '', errorReason: null, knowledgePointName: null, confidence: 0.99,
        })) }
      },
    } })
    const input = { subject: 'MATH', frames: frames.slice(0, 14), page }
    const result = await runGrading(stages, input, 6)
    expect(calls).toEqual([6, 6, 2])
    expect(result.frames.map((frame) => frame.result.frameId)).toEqual(input.frames.map((frame) => frame.frameId))
    await expect(runGrading(stages, input, 0)).rejects.toThrow('判题批次大小必须为正整数')
  })

  it('视觉模型对多题返回无效 JSON 时拆分重试，按原顺序返回全部题', async () => {
    const calls: number[] = []
    const stages = fakeStages({ grader: {
      async grade(input) {
        calls.push(input.frames.length)
        if (input.frames.length > 1) {
          throw new GradingProviderError('BAD_RESPONSE', 'vision', '输出不是 JSON（语法无效）')
        }
        return { subject: 'MATH', frames: input.frames.map((frame) => ({
          frameId: frame.frameId, question: '', studentAnswer: '', result: 'CORRECT' as const,
          explanation: '', errorReason: null, knowledgePointName: null, confidence: 0.99,
        })) }
      },
    } })
    const result = await runGrading(stages, { subject: null, frames: frames.slice(0, 4), page })
    expect(calls).toEqual([4, 2, 1, 1, 2, 1, 1])
    expect(result.frames.map((frame) => frame.result.frameId)).toEqual(frames.slice(0, 4).map((frame) => frame.frameId))
  })

  it('多题请求超时后拆分重试', async () => {
    const calls: number[] = []
    const stages = fakeStages({ grader: {
      async grade(input) {
        calls.push(input.frames.length)
        if (input.frames.length > 2) {
          throw new GradingProviderError('TIMEOUT', 'vision', '请求超时')
        }
        return { subject: 'MATH', frames: input.frames.map((frame) => ({
          frameId: frame.frameId, question: '', studentAnswer: '', result: 'CORRECT' as const,
          explanation: '', errorReason: null, knowledgePointName: null, confidence: 0.99,
        })) }
      },
    } })
    const result = await runGrading(stages, { subject: null, frames: frames.slice(0, 4), page })
    expect(calls).toEqual([4, 4, 2, 2])
    expect(result.frames).toHaveLength(4)
  })

  it('单题也返回无效 JSON 时失败，不编造结果', async () => {
    const stages = fakeStages({ grader: {
      async grade() {
        throw new GradingProviderError('BAD_RESPONSE', 'vision', '输出不是 JSON（内容未结束）')
      },
    } })
    await expect(runGrading(stages, { subject: null, frames: frames.slice(0, 1), page }))
      .rejects.toMatchObject({ kind: 'BAD_RESPONSE' })
  })

  it('任一批失败则整页失败，不返回部分结果', async () => {
    let calls = 0
    const stages = fakeStages({ grader: {
      async grade(input) {
        calls += 1
        if (calls === 2) {
          throw new Error('第二批失败')
        }
        return { subject: 'MATH', frames: input.frames.map((frame) => ({
          frameId: frame.frameId, question: '', studentAnswer: '', result: 'CORRECT' as const,
          explanation: '', errorReason: null, knowledgePointName: null, confidence: 0.99,
        })) }
      },
    } })
    await expect(runGrading(stages, { subject: null, frames, page })).rejects.toThrow('第二批失败')
  })

  it('并行度 2 时批次并发执行，结果仍按原顺序合并', async () => {
    let inFlight = 0
    let peak = 0
    const stages = fakeStages({
      options: { ...options, batchParallelism: 2 },
      grader: {
        async grade(input) {
          inFlight += 1
          peak = Math.max(peak, inFlight)
          // 延迟让并发窗口可观测：串行时峰值永远是 1。
          await new Promise((resolve) => setTimeout(resolve, 10))
          inFlight -= 1
          return { subject: 'MATH', frames: input.frames.map((frame) => ({
            frameId: frame.frameId, question: '', studentAnswer: '', result: 'CORRECT' as const,
            explanation: '', errorReason: null, knowledgePointName: null, confidence: 0.99,
          })) }
        },
      },
    })
    const input = frames.slice(0, 6)
    const result = await runGrading(stages, { subject: null, frames: input, page }, 2)
    expect(peak).toBe(2)
    expect(result.frames.map((frame) => frame.result.frameId)).toEqual(input.map((frame) => frame.frameId))
  })

  it('入参未给学科时取第一个非空的批次识别结果', async () => {
    let calls = 0
    const stages = fakeStages({ grader: {
      async grade(input) {
        calls += 1
        return { subject: calls === 1 ? null : 'MATH', frames: input.frames.map((frame) => ({
          frameId: frame.frameId, question: '', studentAnswer: '', result: 'CORRECT' as const,
          explanation: '', errorReason: null, knowledgePointName: null, confidence: 0.99,
        })) }
      },
    } })
    const result = await runGrading(stages, { subject: null, frames: frames.slice(0, 4), page }, 2)
    expect(result.subject).toBe('MATH')
  })

  it('并行执行时任一批失败仍整页失败', async () => {
    let calls = 0
    const stages = fakeStages({
      options: { ...options, batchParallelism: 2 },
      grader: {
        async grade(input) {
          calls += 1
          if (calls === 2) {
            throw new Error('批次失败')
          }
          return { subject: 'MATH', frames: input.frames.map((frame) => ({
            frameId: frame.frameId, question: '', studentAnswer: '', result: 'CORRECT' as const,
            explanation: '', errorReason: null, knowledgePointName: null, confidence: 0.99,
          })) }
        },
      },
    })
    await expect(runGrading(stages, { subject: null, frames: frames.slice(0, 6), page }, 2))
      .rejects.toThrow('批次失败')
  })
})
