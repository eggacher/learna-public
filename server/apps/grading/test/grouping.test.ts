/** 题框规则重分组：去噪、去重、阅读顺序、同一题续行合并。 */
import { describe, expect, it } from 'vitest'
import { MAX_FRAMES, regroupBoxes, sameQuestionLine } from '../src/pipeline/grouping'

const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height })

describe('题框归一化', () => {
  it('越界坐标被裁到页面内', () => {
    const result = regroupBoxes([box(-5, -5, 60, 60)])
    expect(result).toEqual([box(0, 0, 55, 55)])
  })

  it('小题框不因面积小被静默丢弃', () => {
    expect(regroupBoxes([box(10, 10, 2, 2)])).toEqual([box(10, 10, 2, 2)])
  })

  it('完全没有题框时返回 null，避免产出空报告', () => {
    expect(regroupBoxes([])).toBe(null)
  })
})

describe('去重', () => {
  it('同一块墨迹被重复检测时只保留大框', () => {
    const result = regroupBoxes([box(10, 10, 50, 20), box(11, 11, 48, 18)])
    expect(result).toHaveLength(1)
    expect(result![0]).toEqual(box(10, 10, 50, 20))
  })

  it('左右并排的两题不会被误合并', () => {
    const result = regroupBoxes([box(5, 10, 40, 10), box(55, 10, 40, 10)])
    expect(result).toHaveLength(2)
  })
})

describe('阅读顺序', () => {
  it('按行从上到下、行内从左到右排序', () => {
    const result = regroupBoxes([
      box(55, 50, 40, 10), // 第二行右
      box(5, 50, 40, 10), // 第二行左
      box(5, 10, 40, 10), // 第一行
    ])
    expect(result).toEqual([box(5, 10, 40, 10), box(5, 50, 40, 10), box(55, 50, 40, 10)])
  })
})

describe('同一题续行合并（仅按行切题的供应商会打开）', () => {
  it('紧贴的下一行并入同一题', () => {
    const result = regroupBoxes([box(5, 10, 60, 10), box(5, 21, 60, 5)], { mergeLines: true })
    expect(result).toHaveLength(1)
    expect(result![0]).toEqual(box(5, 10, 60, 16))
  })

  it('间隔太远的下一行算另一题', () => {
    const result = regroupBoxes([box(5, 10, 60, 10), box(5, 40, 60, 8)], { mergeLines: true })
    expect(result).toHaveLength(2)
  })

  it('水平错开很多的下一行不合并（可能是另一列）', () => {
    const result = regroupBoxes([box(5, 10, 40, 10), box(60, 11, 30, 5)], { mergeLines: true })
    expect(result).toHaveLength(2)
  })
})

describe('上限', () => {
  it('超过上限时拒绝整页，避免静默漏掉后面的题', () => {
    const many = Array.from({ length: MAX_FRAMES + 15 }, (_, i) => box(5 + (i % 2) * 50, 2 + i * 2, 40, 1.5))
    expect(regroupBoxes(many)).toBeNull()
  })
})

describe('真实切题几何（百度整页打样 2026-10-30）', () => {
  it('相邻两题的缝隙是前一块高度的 13.6%，不能被当成折行合并', () => {
    // 实测像素框：第 1 题 76,235 420×103；第 2 题 78,352 441×110（1240×1754 页面）。
    const page = { width: 1240, height: 1754 }
    const toPct = (left: number, top: number, width: number, height: number) => ({
      x: (left / page.width) * 100,
      y: (top / page.height) * 100,
      width: (width / page.width) * 100,
      height: (height / page.height) * 100,
    })
    const box2 = toPct(78, 352, 441, 110)
    const box1 = toPct(76, 235, 420, 103)
    // 两题应当各自成框：合并后高度会明显大于任一题。
    expect(sameQuestionLine(box1, box2)).toBe(false)
  })

  it('真正的折行（缝隙接近 0）仍然合并', () => {
    const first = { x: 6, y: 10, width: 88, height: 10 }
    const wrapped = { x: 6, y: 20.2, width: 88, height: 8 }
    expect(sameQuestionLine(first, wrapped)).toBe(true)
  })
})
