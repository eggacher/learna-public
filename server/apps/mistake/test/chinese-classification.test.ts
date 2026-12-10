/**
 * 语文分类的确定性验证：受控分类器只按关键词命中，这里验证「语文题能被归到语文节点」。
 * 走单测而不是集成，是因为门禁库压着上千条历史待分类数据，等队列会假红。
 */
import { describe, expect, it } from 'vitest'
import { KNOWLEDGE_POINT_SKELETON, knowledgePointPath } from '../src/mistakes/knowledge-point-skeleton'
import { createFakeClassifier } from '../src/mistakes/providers/fake-classifier'

describe('语文接入 > 分类', () => {
  it('语文题归到语文节点，且节点都在骨架里', async () => {
    const classifier = createFakeClassifier()
    const classified = await classifier.classify({
      question: '《论语》十二章中「温故而知新」的「故」是什么意思？',
      subject: 'CHINESE',
    })
    expect(classified).toMatchObject({ subject: 'CHINESE', label: '文言文阅读' })
    const paths = new Set(KNOWLEDGE_POINT_SKELETON.map((node) => knowledgePointPath(node)))
    expect(paths.has(knowledgePointPath(classified!))).toBe(true)
  })

  it('学科限定时不会把语文题归到数学节点', async () => {
    const classifier = createFakeClassifier()
    // 题干里有「比喻」，但学科是数学：语文关键词不该被采纳
    const classified = await classifier.classify({ question: '请比喻一下这个算式', subject: 'MATH' })
    expect(classified?.subject).not.toBe('CHINESE')
  })

  it('语文骨架覆盖 22 个节点，大类与主题与课标一致', () => {
    const chinese = KNOWLEDGE_POINT_SKELETON.filter((node) => node.subject === 'CHINESE')
    expect(chinese).toHaveLength(22)
    expect(new Set(chinese.map((node) => node.category))).toEqual(
      new Set(['识字与写字', '阅读与鉴赏', '表达与交流']),
    )
    expect(chinese.some((node) => node.label === '文言文阅读')).toBe(true)
    expect(chinese.some((node) => node.label === '修辞手法')).toBe(true)
  })
})
