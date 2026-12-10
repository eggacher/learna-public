/**
 * 受控分类替身的行为边界：关键词命中与「批改侧候选名」两种线索。
 *
 * 提示分支原先只有集成用例覆盖，而集成用例的开销是「必须让服务跑 fake」——
 * 测试因此绑死在开发机的环境变量上。放到单测里同样钉得住，且不依赖进程配置。
 */
import { describe, expect, it } from 'vitest'
import { createFakeClassifier } from '../src/mistakes/providers/fake-classifier'

const classifier = createFakeClassifier()

describe('关键词命中', () => {
  it('乘法题干命中「多位数的乘法」', async () => {
    const result = await classifier.classify({ question: '12 × 8 = ▢', subject: 'MATH' })
    expect(result?.label).toBe('多位数的乘法')
    expect(result?.classifierVersion).toBe('fake-keyword-v1')
  })

  it('学科不符时不硬套关键词', async () => {
    // 题干里有乘号，但这是英语题：不能因为命中了数学关键词就归到数学
    const result = await classifier.classify({ question: '2 × 3 = six', subject: 'ENGLISH' })
    expect(result).toBeNull()
  })
})

describe('批改侧候选名（只作提示）', () => {
  it('关键词认不出时，靠候选名落回骨架节点', async () => {
    const result = await classifier.classify({
      question: 'zzz qqq',
      subject: 'MATH',
      candidateHint: '多位数的乘法',
    })
    expect(result?.label).toBe('多位数的乘法')
    expect(result?.classifierVersion).toBe('fake-hint-v1')
  })

  it('候选名不在骨架里就不采纳，仍是认不出', async () => {
    // D2：只挂已有节点。批改侧给的名字不作准，凭空造节点是不允许的
    const result = await classifier.classify({
      question: 'zzz qqq',
      subject: 'MATH',
      candidateHint: '乘法运算律',
    })
    expect(result).toBeNull()
  })

  it('候选名与学科不符时也不采纳', async () => {
    const result = await classifier.classify({
      question: 'zzz qqq',
      subject: 'ENGLISH',
      candidateHint: '多位数的乘法',
    })
    expect(result).toBeNull()
  })
})
