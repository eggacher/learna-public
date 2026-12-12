/**
 * 题面校验（S35）：模型自述的题面必须有来历，编的、摘到请求句上的一律丢弃。
 *
 * 这几条对应产线上真实翻车过的说法：「以上问题」「再次」都曾把请求句当题面交给解题，
 * 所以「历史里那一轮本身没有题面」必须判不通过，不能只看字面包含。
 */
import { describe, expect, it } from 'vitest'
import { validateProblemText } from './problem-text'
import { resolveAnimationProblem } from '../../animation/animation-request'
import { budgetHistory, type HistoryMessage } from './context-budget'

const CHICKEN = '有鸡兔同笼上有35头下有94足问鸡兔各几盒？'
const reply: HistoryMessage = { role: 'ASSISTANT', text: '好，我一次讲完，跟着每一步看。', stillStuck: false }
const problemTurn: HistoryMessage = { role: 'CHILD', text: CHICKEN, stillStuck: false }

const base = { ownText: '', history: [] as HistoryMessage[], imageReadable: false }

describe('题面校验', () => {
  it('本轮原话里就有题：逐字摘录算数，来历记 OWN_TEXT', () => {
    const outcome = validateProblemText({
      ...base,
      candidate: '鸡兔同笼，6 个头 20 只脚',
      ownText: '用动画讲讲鸡兔同笼，6 个头 20 只脚',
    })
    expect(outcome).toEqual({ problemText: '鸡兔同笼，6 个头 20 只脚', source: 'OWN_TEXT' })
  })

  it('指回之前某一轮：摘的是那一轮的原文，来历记 HISTORY_QUOTE', () => {
    const outcome = validateProblemText({ ...base, candidate: CHICKEN, history: [problemTurn, reply] })
    expect(outcome).toEqual({ problemText: CHICKEN, source: 'HISTORY_QUOTE' })
  })

  it('空白差异不算改字：转写和原文的空格、换行不同也认', () => {
    const outcome = validateProblemText({
      ...base,
      candidate: '有鸡兔同笼 上有35头 下有94足 问鸡兔各几盒？',
      history: [problemTurn, reply],
    })
    expect(outcome.source).toBe('HISTORY_QUOTE')
  })

  it('编的题面（会话里没有）丢弃：REJECTED，没有题面可用', () => {
    const outcome = validateProblemText({ ...base, candidate: '1+1 等于几？', history: [problemTurn, reply] })
    expect(outcome).toEqual({ problemText: null, source: 'REJECTED' })
  })

  it('摘到会话里残留的请求句上也不算：那一轮本身没有题面', () => {
    const stuck: HistoryMessage[] = [
      problemTurn,
      reply,
      { role: 'CHILD', text: '用动画帮我讲解以上问题', stillStuck: false },
      reply,
      { role: 'CHILD', text: '再次用动画给我讲解下', stillStuck: false },
    ]
    expect(validateProblemText({ ...base, candidate: '用动画帮我讲解以上问题', history: stuck }).source).toBe('REJECTED')
    expect(validateProblemText({ ...base, candidate: '再次用动画给我讲解下', history: stuck }).source).toBe('REJECTED')
    // 同一段历史里真正的题仍然认。
    expect(validateProblemText({ ...base, candidate: CHICKEN, history: stuck }).source).toBe('HISTORY_QUOTE')
  })

  it('拍图题的转写没有第二份原文：本轮图读出来了就信任，来历记 IMAGE_TRANSCRIPT', () => {
    const outcome = validateProblemText({
      ...base,
      candidate: '一个长方形，长 6 厘米，宽 4 厘米，它的面积是多少平方厘米？',
      imageReadable: true,
    })
    expect(outcome.source).toBe('IMAGE_TRANSCRIPT')
  })

  it('没读出的图不认转写：只能走前两条，否则丢弃', () => {
    const outcome = validateProblemText({ ...base, candidate: '一个长方形，长 6 厘米，宽 4 厘米，它的面积是多少平方厘米？' })
    expect(outcome.source).toBe('REJECTED')
  })

  it('模型没给题面：NONE，交给正则兜底', () => {
    expect(validateProblemText({ ...base, candidate: null, history: [problemTurn, reply] })).toEqual({
      problemText: null,
      source: 'NONE',
    })
  })

  it('太短或超长的题面不认：一个字区分不出是不是原文片段', () => {
    expect(validateProblemText({ ...base, candidate: '1', ownText: '1+2 等于几' }).source).toBe('REJECTED')
    expect(validateProblemText({ ...base, candidate: 'x'.repeat(1001), ownText: 'x'.repeat(1001) }).source).toBe('REJECTED')
  })
})

describe('S35 历史题面选择', () => {
  it('同一条消息只摘过第一题，仍可逐字引用第二题', () => {
    const second = '求 8×9 的积'
    const history = [{ ...problemTurn, text: CHICKEN + second, problemText: CHICKEN }]
    expect(validateProblemText({ ...base, history, candidate: second })).toEqual({
      problemText: second, source: 'HISTORY_QUOTE',
    })
  })

  it('历史请求句不能作为摘录，兜底跳过它选到原题', () => {
    const request = '用动画帮我讲解以上问题'
    const history = [problemTurn, { ...problemTurn, text: request }]
    expect(validateProblemText({ ...base, history, candidate: request }).source).toBe('REJECTED')
    expect(resolveAnimationProblem(history)).toBe(CHICKEN)
  })

  it('题面在预算外时，兜底不会跨窗口找旧题', () => {
    const stuck = { ...problemTurn, text: '', stillStuck: true }
    const history = [problemTurn, { ...reply, text: '字'.repeat(4000) }, stuck]
    expect(resolveAnimationProblem(budgetHistory(history))).toBeNull()
  })
})
