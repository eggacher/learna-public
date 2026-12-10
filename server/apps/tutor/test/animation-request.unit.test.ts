/**
 * 独立动画句 = 「还是不会」语义（S18 拍板 #3、#15）：整句除了「要动画」没有别的题面时，
 * 入口转成不带正文的固定载荷，题面取上一轮。带了知识点或题面的句子保持原样，交给分档判断。
 * 关键词口径同时是分档替身与模型漏答时的兜底。
 */
import { describe, expect, it } from 'vitest'
import { detectAnimationRequest } from '../src/animation/animation-request'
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
      '鸡兔同笼，6 个头 20 只脚，用动画讲讲吧',
      '给我讲讲将军饮马，用动画',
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
