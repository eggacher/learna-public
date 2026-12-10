/**
 * 数值等价与结论比对的单元测试（S23 步 3）。用例移植研究留档的 gen-cross.test.mjs 正反例，规则不变。
 * 另含 shownIn（讲解词核对）的关键行为：原样包含、分数「6 分之 5」、末位舍入容差。
 */
import { describe, expect, it } from 'vitest'
import { equivalent, formsOf, sameResult, shownIn, coveredByResults } from './values'
import { compareWithSolver } from './cross-check'

describe('equivalent 数学的等价判断', () => {
  it('AC-S23 同一个数的不同写法（84 与 84.0、17.5 与 35/2、2/5 与 0.4）', () => {
    expect(equivalent('84', '84.0')).toBe(true)
    expect(equivalent('17.5', '35/2')).toBe(true)
    expect(equivalent('2/5', '0.4')).toBe(true)
    expect(equivalent('84', '48')).toBe(false)
  })

  it('AC-S23 带 π 的写法等价（16π 与 16*pi）', () => {
    expect(equivalent('16π', '16*pi')).toBe(true)
    expect(equivalent('16π', '16')).toBe(false)
  })

  it('AC-S23 带字母的式子按含义等价（(a+b)*h/2 与 a*h/2+b*h/2）', () => {
    expect(equivalent('(a+b)*h/2', 'a*h/2+b*h/2')).toBe(true)
    expect(equivalent('πr²h', 'pi*r^2*h')).toBe(true)
    expect(equivalent('πrh', 'pi*r^2*h')).toBe(false)
  })

  it('AC-S23 中文公式名与字母等价（(上底+下底)×高÷2）', () => {
    expect(equivalent('(上底+下底)×高÷2', '(a+b)*h/2')).toBe(true)
  })

  it('AC-S23 纯文字退化为归一化后的字符串比较（120度 与 120度）', () => {
    expect(equivalent('120度', '120度')).toBe(true)
    expect(equivalent('120度', '120')).toBe(false)
    expect(equivalent('先拼再算', '先拼再算 ')).toBe(true)
  })
})

describe('formsOf 与 sameResult', () => {
  it('AC-S23 等式结论拆出两边（1/2 = 2/4 同时说了 1/2 和 2/4；夹数的提取会重复列出，研究原版如此）', () => {
    expect(formsOf({ expr: '1/2 = 2/4' })).toEqual(['1/2 = 2/4', '1/2', '2/4', '1/2', '2/4'])
  })

  it('AC-S23 文字里夹着数的把数拿出来（答案是 84 立方厘米 → 84）', () => {
    expect(formsOf({ value: '答案是 84 立方厘米' })).toContain('84')
  })

  it('AC-S23 面积 48 和面积 84 是冲突，不能被相同的名称蒙过去', () => {
    expect(sameResult({ label: '面积', value: '48' }, { label: '面积', value: '84' })).toBe(false)
  })

  it('AC-S23 「2/5 大」和「2/5」是同一个结论；「1/3 大」不是', () => {
    expect(sameResult({ label: '哪个大', value: '2/5 大' }, { label: '比较大的分数', value: '2/5' })).toBe(true)
    expect(sameResult({ label: '哪个大', value: '1/3 大' }, { label: '比较大的分数', value: '2/5' })).toBe(false)
  })

  it('AC-S23 纯文字结论按文字包含比（拼成的图形：长方形）', () => {
    expect(sameResult({ label: '拼成的图形', value: '长方形' }, { label: '拼成的长方形', value: '12' })).toBe(true)
    expect(sameResult({ label: '拼成的图形', value: '正方形' }, { label: '拼成的长方形', value: '12' })).toBe(false)
  })
})

describe('shownIn 讲解词里有没有把数讲出来', () => {
  it('AC-S23 原样出现命中', () => {
    expect(shownIn(['底是 14 厘米'], '14')).toBe(true)
    expect(shownIn(['面积是 84 平方厘米'], '84')).toBe(true)
    expect(shownIn(['面积是 84cm²'], '84')).toBe(true)
  })

  it('AC-S23 分数按「2 分之 1」认', () => {
    expect(shownIn(['答案是 2 分之 1 个'], '1/2')).toBe(true)
    expect(shownIn(['答案是 1/2 个'], '1/2')).toBe(true)
  })

  it('AC-S23 尾零不碍事（1.50 与 1.5、1 与 1.0）；前导零 .5 认不出（matchAll 从数字开头抓，研究原版如此）', () => {
    expect(shownIn(['取 1.50 升'], '1.5')).toBe(true)
    expect(shownIn(['取 1 升'], '1.0')).toBe(true)
    expect(shownIn(['取 .5 升'], '0.5')).toBe(false)
  })

  it('AC-S23 末位舍入算讲了（141.3 与 141.4）；相近整数靠宽松包含也算讲了（14 与 140，研究原版如此）', () => {
    expect(shownIn(['得到 141.4'], '141.3')).toBe(true)
    expect(shownIn(['一共 140 个'], '14')).toBe(true)
    expect(shownIn(['一共 9 个'], '14')).toBe(false)
  })

  it('AC-S23 没讲出来就是不命中', () => {
    expect(shownIn(['没有给出数字'], '14')).toBe(false)
    expect(shownIn([], '14')).toBe(false)
  })

  it('AC-S23 归一化包含是宽松的（2024 年里的 24 也算命中，研究原版如此）', () => {
    expect(shownIn(['2024 年 5 月'], '24')).toBe(true)
  })
})

describe('coveredByResults 独立解题的结论动画能不能对上', () => {
  it('AC-S23 数值结论：动画任何一条有同一个数即可', () => {
    expect(coveredByResults({ label: '剩下', value: '31/2' }, [{ label: '剩下水量', value: '15.5' }])).toBe(true)
    expect(coveredByResults({ label: '剩下', value: '31/2' }, [{ label: '剩下水量', value: '16' }])).toBe(false)
  })

  it('AC-S23 纯文字结论：列举的每一样动画都得提到', () => {
    const listed = { label: '拼成的图形', value: '长方形、平行四边形' }
    expect(coveredByResults(listed, [{ label: '长方形', value: '长方形' }, { label: '平行四边形', value: '平行四边形' }])).toBe(true)
    expect(coveredByResults(listed, [{ label: '长方形', value: '长方形' }])).toBe(false)
  })

  it('AC-S23 既无数又无文字的条目对不上', () => {
    expect(coveredByResults({ label: '思路' }, [{ label: '思路' }])).toBe(false)
  })
})

describe('compareWithSolver 用独立解题核对页面结论（研究正反例）', () => {
  const solved = { answerable: true, results: [{ label: '放进后', value: '31' }, { label: '剩下', value: '31/2', final: true }] }

  it('AC-S23 以独立解题为准：最终答案都有就算一致；动画多报的、中间量没列的只记录', () => {
    const onlyFinal = compareWithSolver({ results: [{ label: '剩下水量', value: '15.5', final: true }] }, solved)
    expect(onlyFinal.verdict).toBe('AGREE')
    expect(onlyFinal.unlisted).toEqual(['放进后 31'])
    const extra = compareWithSolver({ results: [{ value: '15.5', final: true }, { value: '9', final: true }] }, solved)
    expect(extra.verdict).toBe('AGREE')
    expect(extra.extraFinals).toEqual(['9'])
  })

  it('AC-S23 独立解题的最终答案动画里找不到才算对不上；写法不同但数学相同不算', () => {
    expect(compareWithSolver({ results: [{ value: '16', final: true }] }, solved).verdict).toBe('DISAGREE')
    expect(compareWithSolver({ results: [{ value: '31/2', final: true }] }, solved).verdict).toBe('AGREE')
    const formula = { answerable: true, results: [{ expr: 'V = pi * r^2 * h', final: true }] }
    expect(compareWithSolver({ results: [{ value: 'πr²h', final: true }] }, formula).verdict).toBe('AGREE')
    expect(compareWithSolver({ results: [{ value: 'πrh', final: true }] }, formula).verdict).toBe('DISAGREE')
  })

  it('AC-S23 文字类结论按文字比；标签相同但数不同算对不上', () => {
    const shapes = { answerable: true, results: [{ label: '拼成的图形', value: '长方形', final: true }] }
    const several = { results: [{ label: '拼成的长方形', value: '12', final: true }, { label: '拼成的平行四边形', value: '12', final: true }] }
    expect(compareWithSolver(several, shapes).verdict).toBe('AGREE')
    const relation = { answerable: true, results: [{ value: '1/2', final: true }, { value: '2/4', final: true }] }
    expect(compareWithSolver({ results: [{ label: '相等', expr: '1/2 = 2/4', final: true }] }, relation).verdict).toBe('AGREE')
    const wrong = { answerable: true, results: [{ label: '面积', value: '84', final: true }] }
    expect(compareWithSolver({ results: [{ label: '面积', value: '48', final: true }] }, wrong).verdict).toBe('DISAGREE')
    const listed = { answerable: true, results: [{ label: '拼成的图形', value: '长方形、平行四边形', final: true }] }
    expect(compareWithSolver({ results: [{ label: '长方形', value: '长方形', final: true }, { label: '平行四边形', value: '平行四边形', final: true }] }, listed).verdict).toBe('AGREE')
    expect(compareWithSolver({ results: [{ label: '长方形', value: '长方形', final: true }] }, listed).verdict).toBe('DISAGREE')
  })

  it('AC-S23 双方都没标 final 时退回比全部', () => {
    const verdict = compareWithSolver({ results: [{ value: '15.5' }] }, { results: [{ value: '31' }, { value: '31/2' }] })
    expect(verdict.verdict).toBe('DISAGREE')
    expect(verdict.unmatched[0]).toBe('独立解题得到 31，动画里找不到')
  })

  it('AC-S23 独立解题给不出结果（算不了、没返回、没列结果）算没核对上，不拦出卡', () => {
    expect(compareWithSolver({ results: [] }, { answerable: false, reason: '不是数学题' }).verdict).toBe('UNKNOWN')
    expect(compareWithSolver({ results: [] }, null).verdict).toBe('UNKNOWN')
    expect(compareWithSolver({ results: [{ value: '84' }] }, { answerable: true, results: [] }).verdict).toBe('UNKNOWN')
  })

  it('AC-S23 页面没列结论而独立解题有：算对不上（重写时补上）', () => {
    const wrong = { answerable: true, results: [{ label: '面积', value: '84', final: true }] }
    expect(compareWithSolver({}, wrong).verdict).toBe('DISAGREE')
  })
})
