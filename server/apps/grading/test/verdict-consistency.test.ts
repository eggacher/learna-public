/** ADR-0002：小题复算与整题聚合的一致性兜底；回归用例取自产线两份报告的真实矛盾形态。 */
import { describe, expect, it } from 'vitest'
import { stripLatexWrapper } from '../src/pipeline/math-recalc'
import {
  aggregateItemVerdicts,
  applyItemVerdictConsistency,
  demoteUnsupportedWrong,
} from '../src/pipeline/pipeline-stages'
import type { ExplanationItem, FrameGradeResult } from '../src/pipeline/ports'

function makeItem(overrides: Partial<ExplanationItem>): ExplanationItem {
  return {
    label: '第1小题',
    question: '',
    studentLine: '',
    verdict: 'CORRECT',
    detail: '',
    ...overrides,
  }
}

function makeFrame(overrides: Partial<FrameGradeResult>): FrameGradeResult {
  return {
    frameId: 'frame-1',
    question: '',
    studentAnswer: '',
    result: 'CORRECT',
    explanation: '',
    errorReason: null,
    knowledgePointName: null,
    confidence: 0.9,
    ...overrides,
  }
}

describe('剥 LaTeX 包装', () => {
  it('把小题题干与作答行还原成可复算的算式文本', () => {
    expect(stripLatexWrapper('$39550\\div350=$')).toBe('39550÷350=')
    expect(stripLatexWrapper('$125\\times80=$')).toBe('125×80=')
    expect(stripLatexWrapper('$113$')).toBe('113')
  })
})

describe('小题级复算', () => {
  it('ADR-0002 案例1（报告 01M7039 第2题第3小题）：模型 verdict 与自己批语矛盾，复算翻正', () => {
    const applied = applyItemVerdictConsistency(makeFrame({
      result: 'WRONG',
      explanationItems: [
        makeItem({ label: '第3小题', question: '$39550\\div350=$', studentLine: '$113$', verdict: 'WRONG', detail: '该答案正确。经重新核算，此小题答案正确。' }),
      ],
    }), 'MATH')

    expect(applied.frame.explanationItems?.[0].verdict).toBe('CORRECT')
    // 批语同步换成复算口径，不留「红章配对的说法」。
    expect(applied.frame.explanationItems?.[0].detail).toContain('复算')
    expect(applied.frame.result).toBe('CORRECT')
    expect(applied.frame.errorReason).toBe(null)
    expect(applied.changed).toBe(true)
  })

  it('复算判定作答错误时同样覆盖模型判定', () => {
    const applied = applyItemVerdictConsistency(makeFrame({
      result: 'CORRECT',
      explanationItems: [
        makeItem({ label: '第1小题', question: '$25\\times4=$', studentLine: '$90$', verdict: 'CORRECT', detail: '正确' }),
      ],
    }), 'MATH')

    expect(applied.frame.explanationItems?.[0].verdict).toBe('WRONG')
    expect(applied.frame.result).toBe('WRONG')
  })

  it('非算式小题（积最大、应用题）复算不表态，保留模型判定', () => {
    const items = [
      makeItem({ label: '第1小题', question: '用数字 3、4、5、6、7 组成三位数乘两位数，积最大是哪个？', studentLine: '653×74', verdict: 'CORRECT', detail: '组合正确' }),
      makeItem({ label: '第2小题', question: '积最小是哪个？', studentLine: '357×46', verdict: 'CORRECT', detail: '组合正确' }),
    ]
    const applied = applyItemVerdictConsistency(makeFrame({
      result: 'CORRECT',
      explanationItems: items,
    }), 'MATH')

    expect(applied.frame.explanationItems).toEqual(items)
    expect(applied.frame.result).toBe('CORRECT')
    expect(applied.changed).toBe(false)
  })

  it('含 \\frac 的题干仍被护栏挡下，不表态', () => {
    const applied = applyItemVerdictConsistency(makeFrame({
      result: 'CORRECT',
      explanationItems: [
        makeItem({ question: '$\\frac{3}{4}+\\frac{1}{4}=$', studentLine: '$1$', verdict: 'CORRECT' }),
      ],
    }), 'MATH')

    expect(applied.frame.explanationItems?.[0].verdict).toBe('CORRECT')
    expect(applied.changed).toBe(false)
  })

  it('非数学学科只聚合不复算', () => {
    const applied = applyItemVerdictConsistency(makeFrame({
      result: 'CORRECT',
      explanationItems: [
        makeItem({ question: '$3+4=$', studentLine: '$8$', verdict: 'CORRECT' }),
      ],
    }), 'ENGLISH')

    expect(applied.frame.explanationItems?.[0].verdict).toBe('CORRECT')
    expect(applied.changed).toBe(false)
  })
})

describe('整题 result 由小题聚合', () => {
  it('ADR-0002 案例2（报告 01M7039 第4题）：小题全对但整题标需订正，聚合翻正', () => {
    const applied = applyItemVerdictConsistency(makeFrame({
      result: 'WRONG',
      errorReason: null,
      explanationItems: [
        makeItem({ label: '第1小题', verdict: 'CORRECT' }),
        makeItem({ label: '第2小题', verdict: 'CORRECT' }),
      ],
    }), 'MATH')

    expect(applied.frame.result).toBe('CORRECT')
    expect(applied.frame.errorReason).toBe(null)
    expect(applied.changed).toBe(true)
  })

  it('反向矛盾（报告 01M701E 形态）：小题有错但整题标正确，聚合改为需订正', () => {
    const applied = applyItemVerdictConsistency(makeFrame({
      result: 'CORRECT',
      errorReason: null,
      explanationItems: [
        makeItem({ label: '第1小题', verdict: 'CORRECT' }),
        makeItem({ label: '第2小题', verdict: 'WRONG', detail: '积算错了' }),
      ],
    }), 'MATH')

    expect(applied.frame.result).toBe('WRONG')
    // 模型没给整题错因时，用第一条错题小题的明细补齐，避免空错因入库。
    expect(applied.frame.errorReason).toBe('第2小题：积算错了')
  })

  it('模型已给整题错因时保留，不被覆盖', () => {
    const applied = applyItemVerdictConsistency(makeFrame({
      result: 'CORRECT',
      errorReason: null,
      explanationItems: [
        makeItem({ verdict: 'WRONG', detail: '计算结果不对' }),
      ],
    }), 'MATH')

    expect(applied.frame.errorReason).toBe('第1小题：计算结果不对')
    expect(applied.changed).toBe(true)
  })

  it('无错但有看不清的小题时整题标待确认', () => {
    const applied = applyItemVerdictConsistency(makeFrame({
      result: 'CORRECT',
      explanationItems: [
        makeItem({ verdict: 'CORRECT' }),
        makeItem({ verdict: 'UNDETERMINED' }),
      ],
    }), 'MATH')

    expect(applied.frame.result).toBe('UNDETERMINED')
  })

  it('聚合纯函数：任一错→错；无错有看不清→待确认；全对→对', () => {
    expect(aggregateItemVerdicts([{ verdict: 'CORRECT' }, { verdict: 'WRONG' }])).toBe('WRONG')
    expect(aggregateItemVerdicts([{ verdict: 'CORRECT' }, { verdict: 'UNDETERMINED' }])).toBe('UNDETERMINED')
    expect(aggregateItemVerdicts([{ verdict: 'CORRECT' }, { verdict: 'CORRECT' }])).toBe('CORRECT')
  })
})

describe('兜底边界', () => {
  it('没有小题的题不做任何改写（走整题级复算路径）', () => {
    const frame = makeFrame({ result: 'WRONG' })
    const applied = applyItemVerdictConsistency(frame, 'MATH')

    expect(applied.frame).toBe(frame)
    expect(applied.changed).toBe(false)
  })
})

describe('结构安全网（D5）：WRONG 无错因降级待确认', () => {
  it('报告 01M7039 第4题残余形态：无小题、errorReason 空、复算按不出算式，降级待确认', () => {
    const frame = makeFrame({
      result: 'WRONG',
      errorReason: null,
      question: '用数字 3,4,5,6,7 组成一个三位数和一个两位数，什么情况下积最大，什么情况下积最小？',
      explanation: '孩子的两个组合都正确。',
    })
    const demoted = demoteUnsupportedWrong(frame)

    expect(demoted).not.toBe(frame)
    expect(demoted.result).toBe('UNDETERMINED')
    expect(demoted.explanation).toContain('判定依据不足')
  })

  it('模型给了错因的 WRONG 原样保留，不降级', () => {
    const frame = makeFrame({ result: 'WRONG', errorReason: '计算结果不对' })

    expect(demoteUnsupportedWrong(frame)).toBe(frame)
  })

  it('聚合带出错因的 WRONG（有小题路径）不会被安全网误伤', () => {
    const applied = applyItemVerdictConsistency(makeFrame({
      result: 'CORRECT',
      errorReason: null,
      explanationItems: [
        makeItem({ verdict: 'CORRECT' }),
        makeItem({ verdict: 'WRONG', detail: '积算错了' }),
      ],
    }), 'MATH')

    expect(applied.frame.errorReason).not.toBe(null)
    expect(demoteUnsupportedWrong(applied.frame)).toBe(applied.frame)
  })

  it('空字符串错因同样视为拿不出证据', () => {
    const frame = makeFrame({ result: 'WRONG', errorReason: '' })

    expect(demoteUnsupportedWrong(frame).result).toBe('UNDETERMINED')
  })
})
