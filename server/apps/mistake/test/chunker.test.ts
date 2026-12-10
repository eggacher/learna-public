/**
 * 语义切片单测：卡片的核心要求是「按结构与意义边界拆，不按字数硬截」。
 * 这些用例就是这条要求的可执行版本。
 */
import { describe, expect, it } from 'vitest'
import {
  CHUNK_MAX_CHARS,
  CHUNK_STRATEGY_VERSION,
  chunkQuestion,
  embeddingInputOf,
  splitBySentence,
} from '../src/search/chunker'

describe('短题整题一块', () => {
  it('短计算题只产出一个题干块', () => {
    const chunks = chunkQuestion({ question: '12 × 8 = ▢', studentAnswer: '86' })
    expect(chunks.map((chunk) => chunk.type)).toEqual(['STEM', 'ANSWER'])
    expect(chunks[0].text).toBe('12 × 8 = ▢')
    expect(chunks[0].parentIndex).toBeNull()
    // 作答是「怎么错的」的证据，单独成块但不与题干混淆
    expect(chunks[1].text).toBe('86')
  })

  it('解析另起块，不与题干混在一起', () => {
    const chunks = chunkQuestion({
      question: '求 12 × 8',
      explanation: '先算 10×8=80，再算 2×8=16，最后相加得 96。',
    })
    expect(chunks.some((chunk) => chunk.type === 'EXPLANATION')).toBe(true)
  })

  it('错因单独成块（ERROR_CAUSE），排在解析之前，不混进题干', () => {
    const chunks = chunkQuestion({
      question: '12 × 8 = ▢',
      studentAnswer: '86',
      errorReason: '进位加错了。个位没有向十位进一。',
      explanation: '先算 10×8=80，再算 2×8=16，最后相加得 96。',
    })
    expect(chunks.map((chunk) => chunk.type)).toEqual(['STEM', 'ANSWER', 'ERROR_CAUSE', 'EXPLANATION'])
    // 先看「哪一步错了」，再看完整解法，与详情页的阅读顺序一致
    expect(chunks[2].text).toBe('进位加错了。个位没有向十位进一。')
    expect(chunks[3].text).toBe('先算 10×8=80，再算 2×8=16，最后相加得 96。')
    // 与题干分开：embedding 输入带上共用题干，片段类型标明这是错因而不是题目
    const input = embeddingInputOf(chunks[2], {
      knowledgePointPath: 'MATH/数与运算',
      stem: chunks[0].text,
      hasDiagram: false,
    })
    expect(input).toContain('片段类型：ERROR_CAUSE')
    expect(input).toContain('共用题干：12 × 8 = ▢')
  })

  it('没有错因的题切片结果不变：错因是新增输入，老索引无需整体重建', () => {
    const withoutField = chunkQuestion({ question: '12 × 8 = ▢', studentAnswer: '86', explanation: '解析' })
    const withNull = chunkQuestion({
      question: '12 × 8 = ▢',
      studentAnswer: '86',
      errorReason: null,
      explanation: '解析',
    })
    expect(withNull).toEqual(withoutField)
  })

  it('题号与多余空白被规范化掉', () => {
    const chunks = chunkQuestion({ question: '  （3）  24   ×   5 = ▢  ' })
    expect(chunks[0].text).toBe('（3） 24 × 5 = ▢')
  })
})

describe('有小问结构时按小问拆', () => {
  const question = [
    '小明买了一箱苹果，每箱 12 千克，每千克 6 元。',
    '（1）一共花了多少钱？',
    '（2）如果每千克涨价 1 元，需要多花多少钱？',
  ].join('\n')

  it('题干与小问分块，小问挂回题干', () => {
    const chunks = chunkQuestion({ question })
    const stem = chunks.find((chunk) => chunk.type === 'STEM')!
    const subs = chunks.filter((chunk) => chunk.type === 'SUB_QUESTION')
    expect(stem).toBeTruthy()
    expect(subs).toHaveLength(2)
    expect(subs.every((chunk) => chunk.parentIndex === stem.index)).toBe(true)
    expect(subs[0].text).toContain('一共花了多少钱')
  })

  it('小问顺序稳定，父块在子块之前', () => {
    const chunks = chunkQuestion({ question })
    let seenStem = false
    for (const chunk of chunks) {
      if (chunk.type === 'STEM') seenStem = true
      if (chunk.type === 'SUB_QUESTION') expect(seenStem).toBe(true)
    }
    expect(chunks.map((chunk) => chunk.index)).toEqual(chunks.map((_, index) => index))
  })
})

describe('超长题按句子边界切，不切在字中间', () => {
  const long = Array.from({ length: 12 }, (_, index) => `第${index + 1}步，先算出中间结果并检查单位和条件是否一致。`).join('')

  it('每块不超过预算', () => {
    const chunks = chunkQuestion({ question: long })
    expect(chunks.length).toBeGreaterThan(1)
    for (const chunk of chunks) expect(chunk.text.length).toBeLessThanOrEqual(CHUNK_MAX_CHARS)
  })

  it('不产生半句：每块都以标点或句尾结束', () => {
    const chunks = chunkQuestion({ question: long })
    for (const chunk of chunks) {
      expect(/[。；！？!?;]$/.test(chunk.text) || chunk.text.length < CHUNK_MAX_CHARS).toBe(true)
    }
  })

  it('切分后拼回内容不丢字（忽略空白）', () => {
    const chunks = chunkQuestion({ question: long })
    const joined = chunks.map((chunk) => chunk.text).join('').replace(/\s/g, '')
    expect(joined).toBe(long.replace(/\s/g, ''))
  })

  it('无法找到句读时才退让到逗号', () => {
    const noStop = '很长的句子没有句号只有逗号'.repeat(30)
    const parts = splitBySentence(noStop)
    expect(parts.length).toBeGreaterThan(1)
    expect(parts.join('').replace(/\s/g, '')).toBe(noStop.replace(/\s/g, ''))
  })
})

describe('共用条件单独保留', () => {
  it('已知条件成块并挂回题干', () => {
    const question = [
      '已知某商品原价 80 元，现打八折出售。',
      '（1）现价是多少？',
      '（2）比原价便宜多少？',
    ].join('\n')
    const chunks = chunkQuestion({ question })
    const condition = chunks.find((chunk) => chunk.type === 'CONDITION')
    expect(condition?.text).toContain('已知')
    expect(condition?.parentIndex).not.toBeNull()
  })
})

describe('embedding 输入', () => {
  it('带上知识点路径与块类型，非题干块带共用题干', () => {
    const chunks = chunkQuestion({ question: '（1）求面积？\n（2）求周长？' })
    const sub = chunks.find((chunk) => chunk.type === 'SUB_QUESTION')!
    const input = embeddingInputOf(sub, {
      knowledgePointPath: 'MATH/图形与几何/平面图形/三角形面积',
      stem: chunks[0].text,
      hasDiagram: false,
    })
    expect(input).toContain('MATH/图形与几何/平面图形/三角形面积')
    expect(input).toContain('片段类型：SUB_QUESTION')
    expect(input).toContain('共用题干')
  })

  it('图表题明确提示需看原图，不声称文本理解了图形', () => {
    const chunks = chunkQuestion({ question: '求阴影部分面积', hasDiagram: true })
    const input = embeddingInputOf(chunks[0], {
      knowledgePointPath: 'MATH/图形与几何/平面图形/三角形面积',
      stem: null,
      hasDiagram: true,
    })
    expect(input).toContain('需看原图')
  })
})

describe('策略版本', () => {
  it('版本号固定可追溯，改策略必须换版本', () => {
    expect(CHUNK_STRATEGY_VERSION).toBe('semantic-v1')
  })
})
