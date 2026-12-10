/**
 * 拍题错因推断的输出校验（S5「拍题来源补 AI 推断错因」）：
 * 错因类型必须原样落在固定大类里，两个字段要么都有要么都没有，
 * 不合法的输出要抛错走重试，不能被宽松写入——否则学情按类型汇总会把同一个问题拆成几种说法。
 */
import { describe, expect, it } from 'vitest'
import { INFERRED_ERROR_TYPES } from '../src/mistakes/error-inference.port'
import { parseErrorInference } from '../src/mistakes/providers/vision-error-inferrer'
import { MAX_INFERENCE_ATTEMPTS, retryDelayMsOf } from '../src/mistakes/error-inference-worker.service'

describe('拍题错因推断 > 输出校验', () => {
  it('合法输出：错因与类型都收下', () => {
    const result = parseErrorInference(
      JSON.stringify({
        errorReason: '负分数与负数分不清，应选 D',
        errorType: { category: '概念理解错误', detail: '把 -1 排除在负数之外' },
        confidence: 0.9,
      }),
    )
    expect(result).toEqual({ errorReason: '负分数与负数分不清，应选 D', errorType: '概念理解错误' })
  })

  it('带了代码块围栏也能解析', () => {
    const result = parseErrorInference('```json\n{"errorReason":"漏乘高","errorType":{"category":"步骤不完整"}}\n```')
    expect(result.errorType).toBe('步骤不完整')
  })

  it('明确判不出：两个字段都为空，落 READY 走降级文案，不重试', () => {
    expect(parseErrorInference('{"errorReason": null, "errorType": null}')).toEqual({
      errorReason: null,
      errorType: null,
    })
  })

  it('类型不在清单内算不合法（带说明、换说法都不行）', () => {
    expect(() =>
      parseErrorInference('{"errorReason":"算错了","errorType":{"category":"漏情况（有多种情况只考虑了一种）"}}'),
    ).toThrow('MISTAKE_ERROR_INFERENCE_INVALID')
    expect(() =>
      parseErrorInference('{"errorReason":"算错了","errorType":{"category":"粗心"}}'),
    ).toThrow('MISTAKE_ERROR_INFERENCE_INVALID')
  })

  it('只有错因没有类型算不合法：无法进学情统计', () => {
    expect(() => parseErrorInference('{"errorReason":"算错了"}')).toThrow('MISTAKE_ERROR_INFERENCE_INVALID')
  })

  it('只有类型没有错因也算不合法', () => {
    expect(() =>
      parseErrorInference('{"errorReason":null,"errorType":{"category":"计算错误"}}'),
    ).toThrow('MISTAKE_ERROR_INFERENCE_INVALID')
  })

  it('错因过长算不合法：详情页一栏放不下', () => {
    const long = '错'.repeat(121)
    expect(() =>
      parseErrorInference(JSON.stringify({ errorReason: long, errorType: { category: '计算错误' } })),
    ).toThrow('MISTAKE_ERROR_INFERENCE_TOO_LONG')
  })

  it('非 JSON 与字段类型不对都算不合法', () => {
    expect(() => parseErrorInference('不是 JSON')).toThrow('MISTAKE_ERROR_INFERENCE_INVALID')
    expect(() => parseErrorInference(JSON.stringify({ errorReason: 42 }))).toThrow('MISTAKE_ERROR_INFERENCE_INVALID')
    expect(() => parseErrorInference(null)).toThrow('MISTAKE_ERROR_INFERENCE_INVALID')
  })

  it('固定清单就是约定的 7 个大类', () => {
    expect([...INFERRED_ERROR_TYPES]).toEqual([
      '概念理解错误',
      '审题错误',
      '方法选择错误',
      '漏情况',
      '步骤不完整',
      '计算错误',
      '其他',
    ])
  })
})

describe('拍题错因推断 > 失败退避', () => {
  it('前几次快、后面拉长，次数超上限由调用方落 FAILED', () => {
    expect(retryDelayMsOf(1)).toBe(60_000)
    expect(retryDelayMsOf(2)).toBe(300_000)
    expect(retryDelayMsOf(3)).toBe(1_800_000)
    expect(retryDelayMsOf(4)).toBe(7_200_000)
    // 越界不返回 undefined：仍给最长间隔，避免立即重试把供应商故障放大
    expect(retryDelayMsOf(9)).toBe(7_200_000)
    expect(MAX_INFERENCE_ATTEMPTS).toBe(5)
  })
})
