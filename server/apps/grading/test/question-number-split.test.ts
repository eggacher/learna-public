/** 按题号二次切分：层级回退、双栏、小题与小数不被误判。 */
import { describe, expect, it } from 'vitest'
import {
  isMajorQuestionLine,
  isSubQuestionLine,
  pickNumberingLevel,
  splitBlockByQuestionNumber,
} from '../src/pipeline/question-number-split'

const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height })
const line = (text: string, y: number, x = 5, height = 4, width = 85) => ({
  text,
  box: box(x, y, width, height),
})

describe('大题号识别', () => {
  it('行首数字加分隔符算大题号', () => {
    expect(isMajorQuestionLine('1. 算一算，照样子再写出一组算式')).toBe(true)
    expect(isMajorQuestionLine('2、根据 45×6=270 直接写出得数')).toBe(true)
    expect(isMajorQuestionLine('12）用简便方法计算')).toBe(true)
  })

  it('小题不算大题号', () => {
    expect(isMajorQuestionLine('（1）计算130×30时')).toBe(false)
    expect(isMajorQuestionLine('(3) 求半夜气温')).toBe(false)
    expect(isMajorQuestionLine('①(-2)+2=0')).toBe(false)
  })

  it('小数与算式行不算大题号', () => {
    expect(isMajorQuestionLine('1.5×3=4.5')).toBe(false)
    expect(isMajorQuestionLine('13×3=39')).toBe(false)
    expect(isMajorQuestionLine('450×600=270000')).toBe(false)
  })
})

describe('小题号识别', () => {
  it('括号题号后直接跟数字也算（练习册常见写法）', () => {
    expect(isSubQuestionLine('(4)1.4-(-3.6)-5.2-4.3-(-1.5).')).toBe(true)
    expect(isSubQuestionLine('(6)1+2+3+…+2024+(-1)+(-2)+')).toBe(true)
    expect(isSubQuestionLine('（2）|-|-(-2.5)-(-1)-10-1.')).toBe(true)
  })

  it('题号超过两位或括号内不是数字的不算', () => {
    expect(isSubQuestionLine('(2024年)第一学期')).toBe(false)
    expect(isSubQuestionLine('（答）略')).toBe(false)
  })
})

describe('题号层级回退', () => {
  it('有大题号时按大题号切', () => {
    const lines = [line('1. 算一算', 10), line('2. 想一想', 20), line('(1) 3+5', 15)]
    expect(pickNumberingLevel(lines)).toBe('major')
  })

  it('整页没有大题号时退到括号小题号（大奖下挂 (1)-(8) 的练习册）', () => {
    const lines = [
      line('强化训练', 10),
      line('(1) -9+6-(+11)-(-15)', 20),
      line('(2) |-|-(-2.5)-(-1)-10-1', 30),
    ]
    expect(pickNumberingLevel(lines)).toBe('sub')
  })

  it('两级题号都不足两个时切不动', () => {
    expect(pickNumberingLevel([line('强化训练', 10), line('(1) -9+6', 20)])).toBeNull()
  })
})

describe('按题号切分', () => {
  const block = box(0, 20, 100, 70)

  it('一个框里有多个大题号时切开', () => {
    const lines = [
      line('强化训练', 21),
      line('1. 计算下面各题', 26),
      line('(1) 3+5', 32),
      line('(2) 7-2', 38),
      line('2. 用简便方法计算', 46),
      line('(1) 12×5', 52),
      line('3. 解决问题', 60),
    ]
    const boxes = splitBlockByQuestionNumber(block, lines, 'major')
    expect(boxes).toHaveLength(3)
    // 引导语 / 板块标题归入第一题，不凭空丢掉
    expect(boxes[0]!.y).toBeCloseTo(21, 5)
    expect(boxes[1]!.y).toBeCloseTo(46, 5)
    expect(boxes[2]!.y).toBeCloseTo(60, 5)
  })

  it('共同材料和关联小问不能拆成缺少材料的题框', () => {
    const lines = [
      line('阅读下面的材料，回答下列问题：', 22),
      line('小明调查了学校附近的交通情况……', 27),
      line('(1) 根据材料分析原因。', 35),
      line('(2) 结合材料提出建议。', 55),
    ]
    expect(splitBlockByQuestionNumber(block, lines, 'sub')).toEqual([block])
  })

  it('只有一个题号时不拆，避免把题干和作答分家', () => {
    const lines = [line('1. 计算下面各题', 26), line('(1) 3+5', 32), line('(2) 7-2', 38)]
    expect(splitBlockByQuestionNumber(block, lines, 'major')).toEqual([block])
  })

  it('完全没有题号时保留原框', () => {
    expect(splitBlockByQuestionNumber(block, [line('在乘数的末尾添上0', 30)], 'major')).toEqual([
      block,
    ])
  })

  it('编号重复（多个板块各从 1 开始）照样切开', () => {
    const lines = [
      line('1. 算一算', 22),
      line('2. 想一想', 30),
      line('1. 算一算，填一填', 50),
      line('2. 在乘数末尾添上0', 58),
    ]
    expect(splitBlockByQuestionNumber(block, lines, 'major')).toHaveLength(4)
  })

  it('每题的框取到同列下一题开头，写的过程不会被裁掉', () => {
    const lines = [line('(1) 第一题', 25), line('订正：(2) 算式', 40, 5, 4, 60), line('(2) 第二题', 55)]
    const boxes = splitBlockByQuestionNumber(block, lines, 'sub')
    expect(boxes).toHaveLength(2)
    // 第一题的范围一直延伸到第二题开头（40 行里的手写过程也包含在内）
    expect(boxes[0]!.y + boxes[0]!.height).toBeCloseTo(55, 5)
  })

  it('单栏题号行较短时保留原框宽度，避免截掉较长的作答', () => {
    const lines = [line('1. 第一题', 25, 5, 4, 25), line('2. 第二题', 55, 5, 4, 25)]
    const boxes = splitBlockByQuestionNumber(block, lines, 'major')
    expect(boxes).toHaveLength(2)
    for (const item of boxes) {
      expect(item.x).toBe(block.x)
      expect(item.width).toBe(block.width)
    }
  })

  it('识别出的文字跨越题号分界时保留原框', () => {
    const lines = [
      line('1. 第一题', 25),
      line('作答或图中文字', 50, 5, 10),
      line('2. 第二题', 55),
    ]
    expect(splitBlockByQuestionNumber(block, lines, 'major')).toEqual([block])
  })

  it('双栏页按左右两列各切一列，不把两列的题混在一个框里', () => {
    // 左栏 (1)(2) x=5，右栏 (6)(7) x=55：真实版面是两栏并列
    const lines = [
      line('(1) 左一', 25, 5, 4, 40),
      line('(6) 右一', 27, 55, 4, 40),
      line('(2) 左二', 50, 5, 4, 40),
      line('(7) 右二', 52, 55, 4, 40),
    ]
    const boxes = splitBlockByQuestionNumber(block, lines, 'sub')
    expect(boxes).toHaveLength(4)
    const lefts = boxes.map((item) => item.x)
    // 两题落在左栏范围内、两题落在右栏范围内
    expect(lefts.filter((x) => x < 50)).toHaveLength(2)
    expect(lefts.filter((x) => x >= 50)).toHaveLength(2)
  })

  it('切出的框被夹在原框范围内，不吃相邻框的地盘', () => {
    const lines = [line('1. 第一题', 21), line('2. 第二题', 60)]
    for (const item of splitBlockByQuestionNumber(block, lines, 'major')) {
      expect(item.y).toBeGreaterThanOrEqual(block.y)
      expect(item.y + item.height).toBeLessThanOrEqual(block.y + block.height + 1e-9)
    }
  })

  it('框外的行不参与切分', () => {
    const lines = [line('1. 框外', 92), line('2. 框外', 96)]
    expect(splitBlockByQuestionNumber(block, lines, 'major')).toEqual([block])
  })
})
