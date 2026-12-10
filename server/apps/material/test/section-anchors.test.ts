/** 锚点定位纯函数单测：S17 卡六条定位规则，无 LLM、无 IO。 */
import { describe, expect, it } from 'vitest'
import { locateSectionRanges, type SectionAnchor } from '../src/extract/providers/section-anchors'

/** 样例全文：目录区（含全部单元标题）+ 三/四个单元正文。 */
function sampleText(): string {
  return [
    '四年级上册习作指导',
    '目录：第一单元 推荐一个好地方 …… 1',
    '第二单元 我的家人 …… 12',
    '第三单元 写观察日记 …… 24',
    '第一单元习作指导·推荐一个好地方',
    '写作目标是把一个地方介绍清楚。深圳湾公园的海滨风光让人流连忘返。',
    '第二单元习作指导·我的家人',
    '家人的特点是写作的起点。爷爷总是五点起床侍弄他那几盆兰花。',
    '第三单元习作指导·写观察日记',
    '观察日记重在连续记录。绿豆发芽的第三天，嫩茎顶开了豆壳。',
  ].join('\n')
}

function anchor(label: string, firstLine: string): SectionAnchor {
  return { label, firstLine }
}

describe('资料抽取 > 锚点定位', () => {
  it('双标题取后者：目录与正文都有标题时段起点落在正文标题而非目录', () => {
    const text = sampleText()
    // firstLine 置空模拟 LLM 没给副锚，验证 label 兜底路径的 lastIndexOf 语义
    const ranges = locateSectionRanges(text, [anchor('第一单元习作指导·推荐一个好地方', '')])
    expect(ranges).toHaveLength(1)
    expect(ranges[0]?.start).toBe(text.indexOf('第一单元习作指导·推荐一个好地方\n写作目标'))
    expect(ranges[0]?.end).toBe(text.length)
    expect(ranges[0]?.anchorMatched).toBe(true)
  })

  it('firstLine 优先于 label：正文标题格式漂移时 label 只能命中目录，用 firstLine 命中正文（真机事故回归）', () => {
    // 目录行带括号、正文标题被版面丢掉括号：LLM 抄的 label 带括号只能匹配目录
    const text = [
      '目录',
      '第一单元习作指导·我和（',
      '',
      '）过一天 ................ 26',
      '第四单元习作指导·我和',
      '',
      '过一天',
      '好词语',
      '描写人物形象的词语：单薄、脏兮兮',
      '好开头',
      '《我和诸葛亮过一天》：昨夜，我梦见自己站在一艘战船上。',
    ].join('\n')
    const ranges = locateSectionRanges(text, [
      anchor('第四单元习作指导·我和（ ）过一天', '好词语\n描写人物形象的词语'),
    ])
    expect(ranges).toHaveLength(1)
    // firstLine 命中正文（好词语处），不是目录行
    expect(ranges[0]?.start).toBe(text.indexOf('好词语\n描写人物形象的词语'))
    expect(ranges[0]?.anchorMatched).toBe(true)
  })

  it('空白归一化命中：label 混入空格/换行噪声仍定位成功，位置映射回原文', () => {
    const text = sampleText()
    // LLM 抄标题时可能带断行空格：「第三单元 习作指导·\n写观察日记」
    const ranges = locateSectionRanges(text, [anchor('第三单元 习作指导·\n写观察日记', '')])
    expect(ranges).toHaveLength(1)
    expect(ranges[0]?.start).toBe(text.lastIndexOf('第三单元习作指导·写观察日记'))
    expect(ranges[0]?.anchorMatched).toBe(true)
  })

  it('firstLine 兜底：label 被 OCR 污染找不着时用正文开头定位（段丢标题行保正文）', () => {
    const text = sampleText()
    const ranges = locateSectionRanges(text, [
      anchor('第二单丿习作指导·我的家仌', '家人的特点是写作的起点'),
    ])
    expect(ranges).toHaveLength(1)
    expect(ranges[0]?.start).toBe(text.lastIndexOf('家人的特点是写作的起点'))
    expect(ranges[0]?.anchorMatched).toBe(true)
  })

  it('乱序排序：LLM 报的单元顺序与正文顺序相反时按 start 升序输出且边界正确', () => {
    const text = sampleText()
    const ranges = locateSectionRanges(text, [
      anchor('第三单元习作指导·写观察日记', ''),
      anchor('第一单元习作指导·推荐一个好地方', ''),
      anchor('第二单元习作指导·我的家人', ''),
    ])
    expect(ranges.map((range) => range.label)).toEqual([
      '第一单元习作指导·推荐一个好地方',
      '第二单元习作指导·我的家人',
      '第三单元习作指导·写观察日记',
    ])
    expect(ranges[0]?.end).toBe(ranges[1]?.start)
    expect(ranges[1]?.end).toBe(ranges[2]?.start)
    expect(ranges[2]?.end).toBe(text.length)
  })

  it('非首锚失败并入前段：失败锚不出段，其内容落在前段区间内且前段延伸到下一锚', () => {
    const text = sampleText()
    const ranges = locateSectionRanges(text, [
      anchor('第一单元习作指导·推荐一个好地方', ''),
      anchor('第二单元习作指导·我的家人', ''),
      anchor('第三单亓习作指导·写观察日记', ''),
    ])
    // 第三单元锚失败：只剩两段，第二段一直延伸到文末（覆盖第三单元内容）
    expect(ranges).toHaveLength(2)
    expect(ranges[1]?.label).toBe('第二单元习作指导·我的家人')
    expect(ranges[1]?.end).toBe(text.length)
    expect(text.slice(ranges[1]?.start ?? 0)).toContain('观察日记重在连续记录')
  })

  it('首锚失败 start=0：首段从 0 开始且 anchorMatched=false，后续锚正常切分', () => {
    const text = sampleText()
    const ranges = locateSectionRanges(text, [
      anchor('第一单圓习作指导·推荐一个好地方', ''),
      anchor('第二单元习作指导·我的家人', ''),
    ])
    expect(ranges).toHaveLength(2)
    expect(ranges[0]?.start).toBe(0)
    expect(ranges[0]?.anchorMatched).toBe(false)
    expect(ranges[1]?.start).toBe(text.lastIndexOf('第二单元习作指导·我的家人'))
    expect(ranges[1]?.anchorMatched).toBe(true)
  })

  it('全锚失败退化单段：返回覆盖全文的单一 range 且 anchorMatched=false', () => {
    const text = sampleText()
    const ranges = locateSectionRanges(text, [
      anchor('不存在的标题甲', ''),
      anchor('不存在的标题乙', ''),
    ])
    expect(ranges).toHaveLength(1)
    expect(ranges[0]).toEqual({ label: '不存在的标题甲', start: 0, end: text.length, anchorMatched: false })
  })
})
