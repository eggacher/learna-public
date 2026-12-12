/**
 * 静态检查与形状检查的单元测试（S23 步 3）：移植 gen-check.mjs 的静态规则 + 卡上的形状检查口径。
 * 替身页面 fakePageSource 必须过得了自己这关——门禁栈靠它跑通「自由页道 → 出卡」。
 */
import { describe, expect, it } from 'vitest'
import { staticChecks, shapeChecks, type FreePageAnswer } from './static-checks'
import { fakePageSource } from './fake-page-source'

const goodFacts = {
  givens: [{ label: '上底', value: '4' }],
  results: [{ label: '梯形的面积', value: '84', final: true }],
}

function goodAnswer(overrides: Partial<Record<string, unknown>> = {}): FreePageAnswer {
  return {
    visualizable: true,
    title: '梯形面积公式的由来',
    html: fakePageSource(),
    facts: goodFacts,
    ...overrides,
  } as FreePageAnswer
}

describe('staticChecks 静态检查', () => {
  it('AC-S23 替身页面通过（有 svg、有 script、无外链、不超长）', () => {
    expect(staticChecks(fakePageSource())).toHaveLength(0)
  })

  it('AC-S23 缺 svg 拦下', () => {
    expect(staticChecks(fakePageSource().replace(/<svg[\s\S]*<\/svg>/, ''))).toContainEqual(expect.stringContaining('svg'))
  })

  it('AC-S23 缺脚本拦下', () => {
    expect(staticChecks(fakePageSource().replace(/<script>[\s\S]*<\/script>/, ''))).toContainEqual(expect.stringContaining('没有脚本'))
  })

  it('AC-S23 外链脚本、样式表、图片、iframe 都拦下', () => {
    expect(staticChecks(fakePageSource().replace('</title>', '</title><script src="https://cdn.example.com/x.js"></script>')).join('')).toContain('外部')
    expect(staticChecks(fakePageSource().replace('</title>', '</title><link rel="stylesheet" href="//a.b/c.css">')).join('')).toContain('外部')
    expect(staticChecks(fakePageSource().replace('</svg>', '</svg><img src="/x.png">')).join('')).toContain('外部')
    expect(staticChecks(fakePageSource().replace('</body>', '<iframe src="about:blank"></iframe>')).join('')).toContain('外部')
  })

  it('AC-S23 fetch、XHR、WebSocket、sendBeacon、动态 import 都拦下', () => {
    for (const snippet of ['fetch("/api")', 'new XMLHttpRequest()', 'new WebSocket("wss://x")', 'navigator.sendBeacon("/log")', 'import("/x.js")']) {
      const html = fakePageSource().replace('draw(0);', `draw(0); ${snippet};`)
      expect(staticChecks(html).join(''), snippet).toContain('外部')
    }
  })

  it('AC-S23 注释里的网址放过（会先剥注释）', () => {
    const html = fakePageSource().replace('draw(0);', 'draw(0); // 参考了 https://example.com 的画法')
    expect(staticChecks(html)).toHaveLength(0)
  })

  it('AC-S23 超 30000 字符拦下', () => {
    const long = fakePageSource().replace('</style>', '</style>').padEnd(30001, 'x')
    expect(staticChecks(long)).toContainEqual(expect.stringContaining('太长'))
  })
})

describe('shapeChecks 模型答案的形状检查', () => {
  it('AC-S23 好答案通过', () => {
    expect(shapeChecks(goodAnswer())).toHaveLength(0)
  })

  it('AC-S23 不是对象直接拦', () => {
    expect(shapeChecks('不是 JSON')).toContainEqual(expect.stringContaining('JSON 对象'))
  })

  it('S34 拿不到页面（模型空响应/超时）只报这一件事，交给重写', () => {
    const errors = shapeChecks({ writeFailed: true, writeFailure: '模型没有返回内容' })
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('模型没有返回内容')
    // 没给原因也能退回一条人话，不能让重写提示里出现空串。
    expect(shapeChecks({ writeFailed: true })[0]).toContain('没有返回可用内容')
  })

  it('AC-S23 截断答案只报截断（别的错等重写后再看）', () => {
    const errors = shapeChecks({ visualizable: true, title: '', truncated: true })
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('被截断')
  })

  it('AC-S23 visualizable:false 且带了原因，通过（自由页道按正当回答处理）；没带原因拦下', () => {
    expect(shapeChecks({ visualizable: false, reason: '不适合动画' })).toHaveLength(0)
    expect(shapeChecks({ visualizable: false })).toContainEqual(expect.stringContaining('reason'))
  })

  it('AC-S23 缺 html、html 不是字符串拦下', () => {
    expect(shapeChecks({ visualizable: true, title: 't', facts: goodFacts })).toContainEqual(expect.stringContaining('html'))
    expect(shapeChecks({ visualizable: true, title: 't', html: 42, facts: goodFacts })).toContainEqual(expect.stringContaining('html'))
  })

  it('AC-S23 缺 title 拦下', () => {
    expect(shapeChecks({ visualizable: true, html: fakePageSource(), facts: goodFacts })).toContainEqual(expect.stringContaining('title'))
  })

  it('AC-S23 facts 不是对象拦下', () => {
    expect(shapeChecks({ visualizable: true, title: 't', html: fakePageSource(), facts: 'no' })).toContainEqual(expect.stringContaining('facts'))
    expect(shapeChecks({ visualizable: true, title: 't', html: fakePageSource() })).toContainEqual(expect.stringContaining('facts'))
  })

  it('AC-S23 facts.results 缺失或为空拦下', () => {
    expect(shapeChecks({ visualizable: true, title: 't', html: fakePageSource(), facts: { givens: [] } })).toContainEqual(expect.stringContaining('results'))
    expect(shapeChecks({ visualizable: true, title: 't', html: fakePageSource(), facts: { givens: [], results: [] } })).toContainEqual(expect.stringContaining('results'))
  })

  it('AC-S23 结论条目可以是纯文字（比对时按文字包含比，研究口径）', () => {
    expect(shapeChecks({ visualizable: true, title: 't', html: fakePageSource(), facts: { givens: [], results: [{ label: '拼成的图形', value: '长方形' }] } })).toHaveLength(0)
  })
})
