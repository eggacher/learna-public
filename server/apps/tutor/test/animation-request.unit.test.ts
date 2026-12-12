/**
 * 独立动画句 = 「还是不会」语义（S18 拍板 #3、#15）：整句除了「要动画」没有别的题面时，
 * 入口转成不带正文的固定载荷，题面取上一轮。带了知识点或题面的句子保持原样，交给分档判断。
 * 关键词口径同时是分档替身与模型漏答时的兜底。
 */
import { describe, expect, it } from 'vitest'
import { detectAnimationRequest, extractAnimationTopic, resolveAnimationProblem } from '../src/animation/animation-request'
import { parseSendMessage } from '../src/tutor/tutor-request'

describe('独立动画句', () => {
  it('用户原话转换为不带题面的固定载荷', () => {
    for (const text of ['用个动画给我讲讲吧', '看动画', '能用动画给我讲讲吗']) {
      expect(parseSendMessage({ text })).toEqual({ text: '', imageId: null, stillStuck: true })
    }
  })
  it('换各种说法都算：带连接词、说想看、指回上一轮的题，都没有新题面', () => {
    for (const text of [
      '我想看动画的解法',
      '那来个动画吧',
      '动画呢',
      '能不能来一个动画',
      '这道题能不能用动画讲解一下',
      '它可以用动画讲讲吗',
      '请用动画演示一下',
      '用动画看看',
      // 2026-12-11 产线上遇到的说法：请求句语序是「动画 → 帮我 → 讲解」，题面只是「以上问题」
      '用动画帮我讲解以上问题',
      '用动画帮我讲解一下上面那道题',
      '帮我用动画讲讲以上这题',
      '能不能用动画讲讲刚才那道题',
      // 2026-12-12 产线：句首多一个「再次」，尾部的请求词被剥掉后只剩它，被当成题面交给解题
      '再次用动画给我讲解下',
      '重新用动画讲讲',
      '再用动画给我讲一遍',
      '那再来一次用动画讲讲',
    ]) {
      expect(parseSendMessage({ text })).toEqual({ text: '', imageId: null, stillStuck: true })
    }
  })
  it('带了知识点或题面时保留原话，是否算明确要求交给分档判断', () => {
    for (const text of [
      '用动画给我讲解下将军饮马问题',
      '那用动画给我讲解下将军饮马？',
      '给我用动画讲解下初一数学裂解问题',
      '将军饮马能用动画讲吗',
      '用动画讲讲 1+2',
      '用动画帮我讲解 3x+2=8',
      '鸡兔同笼，6 个头 20 只脚，用动画讲讲吧',
      '给我讲讲将军饮马，用动画',
      // 「再次」后面带了真题面时它只是口头填充，题面照常保留
      '再次用动画讲讲鸡兔同笼',
    ]) {
      expect(parseSendMessage({ text })).toEqual({ text, imageId: null, stillStuck: false })
    }
  })
  it('否定、谈动画本身、转述别人、带题图都不转换', () => {
    for (const text of [
      '不要动画给我讲讲',
      '不要用动画讲鸡兔同笼',
      '能不能不要用动画',
      '动画片是什么',
      '给我讲讲动画是怎么做的',
      '我喜欢看动画片',
      '老师上课用动画讲课',
      '用视频来讲解把',
      '这道题我不知道怎么下手',
    ]) {
      expect(parseSendMessage({ text })).toEqual({ text, imageId: null, stillStuck: false })
    }
    expect(parseSendMessage({ text: '看动画', imageId: 'img_1' })).toEqual({ text: '看动画', imageId: 'img_1', stillStuck: false })
  })
})

describe('制作动画时取题面', () => {
  const problem = { role: 'CHILD' as const, text: '鸡兔同笼，上有35头下有94足，鸡兔各有几只？' }
  const reply = { role: 'ASSISTANT' as const, text: '好，我一次讲完，跟着每一步看。' }

  it('指回上一题的请求句不算题面，继续往前找那道题', () => {
    expect(resolveAnimationProblem([problem, reply, { role: 'CHILD', text: '用动画帮我讲解以上问题' }])).toBe(problem.text)
    // 连续两次指回都不算，仍回到那道真题（产线上失败过两次的会话就是这样）。
    expect(
      resolveAnimationProblem([
        problem,
        { role: 'CHILD', text: '用动画帮我讲解以上问题' },
        { role: 'CHILD', text: '帮我用动画讲解以上问题' },
      ]),
    ).toBe(problem.text)
  })

  it('句首只多了一个「再次」的请求句也不算题面，题面取上一轮那道题', () => {
    expect(resolveAnimationProblem([problem, reply, { role: 'CHILD', text: '再次用动画给我讲解下' }])).toBe(problem.text)
    // 取题面这一层同样要认得出口头填充：不能把「再次」当成题面交出去。
    expect(extractAnimationTopic('再次用动画给我讲解下')).toBe('')
    expect(extractAnimationTopic('再次用动画讲讲鸡兔同笼')).toBe('鸡兔同笼')
  })

  it('「还是不会」按钮的空正文跳过，题面取上一条孩子消息', () => {
    expect(resolveAnimationProblem([problem, reply, { role: 'CHILD', text: '' }])).toBe(problem.text)
  })

  it('请求里带了题面就用题面本身', () => {
    expect(resolveAnimationProblem([{ role: 'CHILD', text: '用动画讲讲韦恩图' }])).toBe('韦恩图')
  })

  it('会话里只有请求、没有题面时返回空，不做动画', () => {
    expect(resolveAnimationProblem([{ role: 'CHILD', text: '用动画帮我讲解以上问题' }])).toBeNull()
    expect(resolveAnimationProblem([reply])).toBeNull()
    expect(resolveAnimationProblem([])).toBeNull()
  })
})

describe('分档用的关键词口径', () => {
  it('句中向小书童要动画讲解为真', () => {
    for (const text of [
      '用动画给我讲解下将军饮马问题',
      '那用动画给我讲解下将军饮马？',
      '给我用动画讲解下初一数学裂解问题',
      '分数裂项是什么，用动画讲讲',
      '用动画讲讲 1+2',
      '能用动画讲讲鸡兔同笼吗',
    ]) {
      expect(detectAnimationRequest(text), text).toBe(true)
    }
  })
  it('谈动画本身、否定、转述别人、没提动画都为假', () => {
    for (const text of [
      '动画片是什么',
      '给我讲讲动画是怎么做的',
      '我喜欢看动画片',
      '不要动画给我讲讲',
      '不要用动画讲鸡兔同笼',
      '能不能不要用动画',
      '老师上课用动画讲课',
      '数学课上看过动画',
      '老师是用动画演示的',
      '这道题我不知道怎么下手',
      '用视频来讲解把',
    ]) {
      expect(detectAnimationRequest(text), text).toBe(false)
    }
  })
})
