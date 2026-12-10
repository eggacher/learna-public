/**
 * 判定与出题替身的纯函数规格：这些规则一旦放松，就会出现「格式差异被判错」
 * 或「半道题被当成有效题」——都在孩子侧不可回滚。
 */
import { describe, expect, it } from 'vitest'
import { answerMatches } from '../src/reviews/judging.service'
import { toVerdict } from '../src/reviews/providers/answer-judge'
import { createFakeGenerator, createFakeJudge, normalizeAnswer } from '../src/reviews/providers/fake-providers'
import { toGeneratedQuestion } from '../src/reviews/providers/question-generator'

describe('精确比对', () => {
  it('忽略空格、全角与句末标点后相等即答对', () => {
    expect(answerMatches('104', '104')).toBe(true)
    expect(answerMatches(' 104 ', '104')).toBe(true)
    expect(answerMatches('１０４', '104')).toBe(true)
    expect(answerMatches('104。', '104')).toBe(true)
    expect(answerMatches('1/2', '1 / 2')).toBe(true)
  })

  it('空作答不算答对：不能因为「都对不上」就默认正确', () => {
    expect(answerMatches('', '104')).toBe(false)
    expect(answerMatches(null, '104')).toBe(false)
    expect(answerMatches('103', '104')).toBe(false)
  })
})

describe('模型判定结果解析', () => {
  it('只认三个结论，别名归一', () => {
    expect(toVerdict('{"result":"CORRECT","reason":null}')).toEqual({ result: 'CORRECT', reason: null })
    expect(toVerdict('```json\n{"result":"right"}\n```')).toEqual({ result: 'CORRECT', reason: null })
    expect(toVerdict('{"result":"WRONG"}').result).toBe('WRONG')
  })

  it('乱答或不认识的结论一律 UNDETERMINED，并说明原因', () => {
    expect(toVerdict('不是 JSON').result).toBe('UNDETERMINED')
    expect(toVerdict('{"result":"MAYBE"}').result).toBe('UNDETERMINED')
    const verdict = toVerdict('{"result":"UNDETERMINED","reason":"照片太模糊"}')
    expect(verdict.result).toBe('UNDETERMINED')
    expect(verdict.reason).toBe('照片太模糊')
  })
})

describe('假出题替身（CI 默认）', () => {
  it('同一输入永远出一模一样的题，答案可精确比对', async () => {
    const generator = createFakeGenerator()
    const input = {
      sourceQuestion: '12 × 8 = ▢',
      sourceStudentAnswer: '86',
      sourceExplanation: '解析',
      subject: 'MATH',
      knowledgePointPath: 'MATH/运算/乘法/多位数乘法',
      gradeLevel: 'GRADE_4',
    }
    const first = await generator.generate(input)
    const second = await generator.generate(input)
    expect(first).toEqual(second)
    expect(first.question).toBe('13 × 8 = ▢')
    expect(first.standardAnswer).toBe('104')
    expect(first.judgeable).toBe(true)
    // 提示不能泄露答案
    expect(first.hint).not.toContain('104')
    expect(first.mainKnowledgePointPath).toBe('MATH/运算/乘法/多位数乘法')
  })

  it('认不出算式时出开放题：不标可精确比对，避免开放答案被逐字判定', async () => {
    const generated = await createFakeGenerator().generate({
      sourceQuestion: '用几句话描写春天',
      sourceStudentAnswer: '春天来了',
      sourceExplanation: null,
      subject: 'UNKNOWN',
      knowledgePointPath: null,
      gradeLevel: null,
    })
    expect(generated.judgeable).toBe(false)
    expect(generated.mainKnowledgePointPath).toBeNull()
  })

  it('假判定与精确比对同规则，图片一律 UNDETERMINED', async () => {
    const judge = createFakeJudge()
    expect((await judge.judgeText({ question: 'q', standardAnswer: '104', answerText: '104' })).result).toBe('CORRECT')
    expect((await judge.judgeText({ question: 'q', standardAnswer: '104', answerText: '103' })).result).toBe('WRONG')
    const image = await judge.judgeImage({
      question: 'q',
      standardAnswer: '104',
      answerImage: { content: Buffer.from([0x89, 0x50]), contentType: 'image/png' },
    })
    expect(image.result).toBe('UNDETERMINED')
    expect(image.reason).toContain('清晰')
  })
})

describe('生成结果校验', () => {
  const input = {
    sourceQuestion: '12 × 8 = ▢',
    sourceStudentAnswer: '86',
    sourceExplanation: null,
    subject: 'MATH',
    knowledgePointPath: null,
    gradeLevel: null,
  }

  it('五个字段齐备才收，缺一条就判失败（宁可重试也不给孩子半道题）', () => {
    expect(
      toGeneratedQuestion(
        { question: '13 × 8 = ▢', standardAnswer: '104', judgeable: true, hint: '拆分', explanation: '分步' },
        input,
      ),
    ).not.toBeNull()
    expect(toGeneratedQuestion({ question: '13 × 8 = ▢', standardAnswer: '104', judgeable: true, hint: '拆分' }, input)).toBeNull()
    expect(toGeneratedQuestion({ question: '', standardAnswer: '104', judgeable: true, hint: 'a', explanation: 'b' }, input)).toBeNull()
    expect(toGeneratedQuestion('不是对象', input)).toBeNull()
  })

  it('judgeable 只认严格的 true：字符串 "true" 不当作可精确判定', () => {
    const generated = toGeneratedQuestion(
      { question: 'q', standardAnswer: 'a', judgeable: 'true', hint: 'h', explanation: 'e' },
      input,
    )
    expect(generated?.judgeable).toBe(false)
  })
})

describe('答案归一化', () => {
  it('全角转半角、去空白、去句末句号、小写化', () => {
    expect(normalizeAnswer('  ＡＢＣ 。')).toBe('abc')
    expect(normalizeAnswer('1 / 2')).toBe('1/2')
  })
})
