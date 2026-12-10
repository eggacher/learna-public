/** 生成失败的退避阶梯（AC：失败不丢题、可恢复）——纯函数规格，避免线上「失败即丢题」。 */
import { describe, expect, it } from 'vitest'
import { errorCodeOf, nextGenAtFor } from '../src/reviews/generation-worker.service'

describe('生成失败退避', () => {
  const now = Date.parse('2026-11-01T00:00:00Z')

  it('第 1、2 次失败分别退避 1 分钟与 5 分钟，仍是可重试的等待态', () => {
    expect(nextGenAtFor(1, now)?.toISOString()).toBe('2026-11-01T00:01:00.000Z')
    expect(nextGenAtFor(2, now)?.toISOString()).toBe('2026-11-01T00:05:00.000Z')
  })

  it('第 3 次失败不再排期：标记失败，等人工重触发', () => {
    expect(nextGenAtFor(3, now)).toBeNull()
    expect(nextGenAtFor(4, now)).toBeNull()
  })

  it('次数为 0 也给出等待时间，不会原地死循环重试', () => {
    expect(nextGenAtFor(0, now)?.toISOString()).toBe('2026-11-01T00:01:00.000Z')
  })
})

describe('错误码归一', () => {
  it('只透传固定前缀码，其余一律模型不可用', () => {
    expect(errorCodeOf(new Error('REVIEW_QUESTION_GENERATION_FAILED'))).toBe('REVIEW_QUESTION_GENERATION_FAILED')
    expect(errorCodeOf(new Error('socket hang up'))).toBe('REVIEW_MODEL_UNAVAILABLE')
    expect(errorCodeOf(undefined)).toBe('REVIEW_MODEL_UNAVAILABLE')
  })
})
