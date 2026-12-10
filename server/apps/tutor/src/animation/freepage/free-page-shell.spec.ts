import { describe, expect, it } from 'vitest'
import vm from 'node:vm'
import {
  CAPTION_MAX_CHARS,
  FREE_PAGE_FRAME_CSP,
  FREE_PAGE_SHELL_CSP,
  PAGE_BOOTSTRAP_JS,
  PAGE_ERROR_MAX_CHARS,
  READY_TIMEOUT_MS,
  renderFreePageShellHtml,
  SHELL_RUNTIME_JS,
} from './free-page-shell'

/** 带动画边界的外壳完整脚本块（SHELL_LIMITS + PAGE_HTML + 运行时），供 node:vm 冒烟。 */
function extractShellScript(html: string): string {
  const matches = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
  expect(matches.length).toBeGreaterThan(0)
  return matches[matches.length - 1][1]
}

interface FakeElement {
  id: string
  disabled: boolean
  textContent: string
  style: Record<string, string>
  contentWindow?: { postMessage: (data: string, targetOrigin: string) => void }
  addEventListener(type: string, handler: () => void): void
  click(): void
}

/** 假 DOM：只实现外壳脚本用到的一小块（取元素、按钮点击、style.display、RN 桥、消息监听、定时器）。 */
function makeShellEnv() {
  const elements: Record<string, FakeElement> = {}
  for (const id of ['page', 'prev', 'next', 'auto', 'soundBtn', 'caption', 'pagefail']) {
    const listeners: Record<string, (() => void)[]> = {}
    elements[id] = {
      id,
      disabled: false,
      textContent: '',
      style: {},
      addEventListener(type: string, handler: () => void) {
        listeners[type] = listeners[type] ?? []
        listeners[type].push(handler)
      },
      click() {
        for (const handler of listeners.click ?? []) handler()
      },
    }
  }
  const framePosts: string[] = []
  const frameWindow = {
    postMessage(data: string, _targetOrigin: string) {
      framePosts.push(data)
    },
  }
  elements.page.contentWindow = frameWindow

  const rnMessages: string[] = []
  const messageListeners: ((event: { source: unknown; data: unknown }) => void)[] = []
  const timers: { id: number; ms: number; fn: () => void; cleared: boolean }[] = []
  let nextTimerId = 1

  const context = {
    document: {
      getElementById: (id: string) => elements[id],
      body: { getBoundingClientRect: () => ({ height: 123.4 }) },
    },
    window: {
      ReactNativeWebView: {
        postMessage: (data: string) => rnMessages.push(data),
      },
      ResizeObserver: undefined,
      addEventListener(type: string, handler: (event: { source: unknown; data: unknown }) => void) {
        if (type === 'message') messageListeners.push(handler)
      },
    },
    setTimeout(fn: () => void, ms: number) {
      const id = nextTimerId++
      timers.push({ id, ms, fn, cleared: false })
      return id
    },
    clearTimeout(id: number) {
      for (const timer of timers) {
        if (timer.id === id) timer.cleared = true
      }
    },
    Math,
    isFinite,
    JSON,
    String,
    Number,
  }

  function run(html: string): void {
    vm.runInContext(extractShellScript(html), vm.createContext(context))
  }

  function dispatch(source: unknown, data: unknown): void {
    for (const listener of messageListeners) listener({ source, data })
  }

  /** 触发还没被 clear 的握手超时定时器（外壳里只有这一个 4s 定时器；自动讲解的是 2600）。 */
  function fireReadyTimeout(): void {
    const timer = timers.find((candidate) => candidate.ms === READY_TIMEOUT_MS && !candidate.cleared)
    if (timer) timer.fn()
  }

  return { elements, framePosts, frameWindow, rnMessages, run, dispatch, fireReadyTimeout }
}

/** 引导脚本的假内嵌框环境。 */
function makeFrameEnv(options: { readyState?: string; learnaStages?: () => number; learnaGo?: (i: number) => string; learnaPlay?: (i: number) => string } = {}) {
  const posts: string[] = []
  const parent = {
    postMessage(data: string, _targetOrigin: string) {
      posts.push(data)
    },
  }
  const listeners: Record<string, ((event: Record<string, unknown>) => void)[]> = {}
  const window: Record<string, unknown> = {}
  if (options.learnaStages) window.learnaStages = options.learnaStages
  if (options.learnaGo) window.learnaGo = options.learnaGo
  if (options.learnaPlay) window.learnaPlay = options.learnaPlay
  window.addEventListener = (type: string, handler: (event: Record<string, unknown>) => void) => {
    listeners[type] = listeners[type] ?? []
    listeners[type].push(handler)
  }
  const context = vm.createContext({
    parent,
    window,
    document: { readyState: options.readyState ?? 'complete' },
    // 冒烟里定时器立即跑：readyState=complete 时 announce 马上发 ready。
    setTimeout(fn: () => void) {
      fn()
      return 1
    },
    Math,
    isFinite,
    JSON,
    String,
    Number,
  })
  vm.runInContext(PAGE_BOOTSTRAP_JS, context)
  function dispatch(source: unknown, data: unknown): void {
    for (const listener of listeners.message ?? []) listener({ source, data })
  }
  function fireWindowEvent(type: string, event: { message?: unknown; reason?: unknown }): void {
    for (const listener of listeners[type] ?? []) listener(event)
  }
  return { posts, parent, dispatch, fireWindowEvent, loadListeners: () => listeners.load ?? [] }
}

describe('自由页可信外壳', () => {
  it('安全评审 A：内嵌框沙箱只给 allow-scripts，没有 same-origin/top-navigation/popups/forms', () => {
    const html = renderFreePageShellHtml({ title: '梯形面积', problemText: '求面积', pageHtml: '<html><body></body></html>' })
    expect(html).toContain('sandbox="allow-scripts"')
    expect(html).not.toContain('allow-same-origin')
    expect(html).not.toContain('allow-top-navigation')
    expect(html).not.toContain('allow-popups')
    expect(html).not.toContain('allow-forms')
  })

  it('安全评审 B：外壳与内嵌页各有一份禁一切外部请求的 CSP', () => {
    const html = renderFreePageShellHtml({ title: '梯形面积', problemText: '求面积', pageHtml: '<html><head></head><body></body></html>' })
    expect(html).toContain(FREE_PAGE_SHELL_CSP)
    expect(FREE_PAGE_FRAME_CSP).toContain("connect-src 'none'")
    expect(FREE_PAGE_FRAME_CSP).toContain("img-src 'none'")
    expect(FREE_PAGE_FRAME_CSP).toContain("form-action 'none'")
    expect(FREE_PAGE_FRAME_CSP).toContain("base-uri 'none'")
    expect(FREE_PAGE_FRAME_CSP).toContain("object-src 'none'")
    // 引导脚本把内嵌页 CSP 注进页面 head（页面内容整体以 JSON 嵌入，按转义后的形式找），不信任页面自带声明
    const jsonEscape = (s: string) => JSON.stringify(s).replace(/</g, '\\u003c').slice(1, -1)
    expect(html).toContain(jsonEscape(`<meta http-equiv="Content-Security-Policy" content="${FREE_PAGE_FRAME_CSP}">`))
  })

  it('安全评审 C：页面 HTML 以 JSON 嵌入并由脚本赋 srcdoc property，`</script>` 逃逸被转义', () => {
    const hostile = '<html><body></body></html><script>a()</script><script>alert(1)</script>'
    const html = renderFreePageShellHtml({ title: '梯形面积', problemText: '求面积', pageHtml: hostile })
    // 内嵌框标签本身不带 srcdoc 属性（转义发生在脚本层，不是 HTML 层）
    expect(html).toContain('<iframe id="page" sandbox="allow-scripts" title="动画画面"></iframe>')
    expect(html).toContain('frame.srcdoc = PAGE_HTML')
    // 页面里的 </script><script>alert(1) 必须以转义形式出现（embedJson 只转 <，足够阻断脚本块边界），不能原样出现在外壳文档里
    expect(html).not.toContain('</script><script>alert(1)')
    expect(html).toContain('\\u003c/script>\\u003cscript>alert(1)\\u003c/script>')
  })

  it('题面与标题一律转义后进外壳 DOM', () => {
    const html = renderFreePageShellHtml({
      title: '<img src=x onerror=alert(1)>标题',
      problemText: '题面含 "引号" 与 <b>标签</b>',
      pageHtml: '<html><body></body></html>',
    })
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;标题')
    expect(html).toContain('题面含 &quot;引号&quot; 与 &lt;b&gt;标签&lt;/b&gt;')
    expect(html).not.toContain('<img src=x')
  })

  it('CSP 注进页面 head、引导脚本注在 </body> 前；缺 head/body 也有兜底位置', () => {
    // 页面内容进外壳后整体 JSON 转义，找引导脚本要按转义后的形式找（去外层引号）
    const jsonEscape = (s: string) => JSON.stringify(s).replace(/</g, '\\u003c').slice(1, -1)
    const full = renderFreePageShellHtml({ title: 't', problemText: 'p', pageHtml: '<html><head><title>x</title></head><body><p>hi</p></body></html>' })
    const headAt = full.indexOf('<head>')
    const cspAt = full.indexOf(FREE_PAGE_FRAME_CSP)
    const bootstrapAt = full.indexOf(jsonEscape(`<script>${PAGE_BOOTSTRAP_JS}</script>`))
    expect(cspAt).toBeGreaterThan(headAt)
    expect(bootstrapAt).toBeGreaterThan(0)
    // 引导脚本在页面自身内容之后（body 结束前），且整段都在 JSON 串里（外壳文档的 </body> 之前）
    expect(full.indexOf(jsonEscape('<p>hi</p>'))).toBeGreaterThan(0)
    expect(full.indexOf(jsonEscape('<p>hi</p>'))).toBeLessThan(bootstrapAt)
    const bare = renderFreePageShellHtml({ title: 't', problemText: 'p', pageHtml: '<p>no head no body</p>' })
    // 没有 head：CSP 顶到页面最前；没有 body：引导脚本追加在页面最后
    const bareCspAt = bare.indexOf(FREE_PAGE_FRAME_CSP)
    const barePageAt = bare.indexOf(jsonEscape('<p>no head no body</p>'))
    expect(bareCspAt).toBeGreaterThan(0)
    expect(bareCspAt).toBeLessThan(barePageAt)
    expect(bare.lastIndexOf(jsonEscape(`<script>${PAGE_BOOTSTRAP_JS}</script>`))).toBeGreaterThan(barePageAt)
  })
})

describe('外壳运行时（node:vm 冒烟）', () => {
  const goodPage = '<html><body><p>页面</p></body></html>'

  function readyShell(stageCount = 3) {
    const env = makeShellEnv()
    env.run(renderFreePageShellHtml({ title: '梯形面积', problemText: '求面积', pageHtml: goodPage }))
    env.dispatch(env.frameWindow, JSON.stringify({ type: 'learna-page:ready', stageCount }))
    return env
  }

  it('握手：ready 后向内嵌框发 go(0)，按钮按幕数解禁，握手定时器被清掉', () => {
    const env = readyShell(3)
    expect(env.framePosts).toHaveLength(1)
    expect(JSON.parse(env.framePosts[0])).toEqual({ type: 'learna-page:go', stage: 0 })
    expect(env.elements.prev.disabled).toBe(true)
    expect(env.elements.next.disabled).toBe(false)
    expect(env.elements.auto.disabled).toBe(false)
    env.fireReadyTimeout()
    // 已就绪：超时不再触发失败提示
    expect(env.elements.pagefail.style.display).toBeUndefined()
  })

  it('字幕：caption 上屏；开了声音才发 learna-tts，且文本限长', () => {
    const env = readyShell(3)
    env.elements.soundBtn.click()
    const long = '长'.repeat(CAPTION_MAX_CHARS + 50)
    env.dispatch(env.frameWindow, JSON.stringify({ type: 'learna-page:caption', stage: 0, text: long }))
    expect(env.elements.caption.textContent).toHaveLength(CAPTION_MAX_CHARS)
    const speaks = env.rnMessages.map((raw) => JSON.parse(raw)).filter((msg) => msg.type === 'learna-tts' && msg.action === 'speak')
    expect(speaks).toHaveLength(1)
    expect(speaks[0].text).toHaveLength(CAPTION_MAX_CHARS)
    expect(speaks[0].text.endsWith('长')).toBe(true)
  })

  it('安全评审 D：来源不是内嵌框的消息一概不理', () => {
    const env = readyShell(3)
    const before = env.framePosts.length
    env.dispatch({ postMessage() {} }, JSON.stringify({ type: 'learna-page:error', message: '伪造' }))
    env.dispatch({}, JSON.stringify({ type: 'learna-page:caption', stage: 0, text: '伪造字幕' }))
    expect(env.framePosts).toHaveLength(before)
    expect(env.elements.pagefail.style.display).toBeUndefined()
    expect(env.elements.caption.textContent).toBe('')
  })

  it('安全评审 D：幕数钳到 MAX_STAGES，页面谎报大数也不出界', () => {
    const env = readyShell(999)
    for (let i = 0; i < 20; i += 1) env.elements.next.click()
    const last = JSON.parse(env.framePosts[env.framePosts.length - 1])
    expect(last.stage).toBeLessThanOrEqual(7)
    expect(env.elements.next.disabled).toBe(true)
  })

  it('失败：幕数不对 / error 消息 / 4 秒没 ready，都停用按钮并给卡内提示', () => {
    const badCount = makeShellEnv()
    badCount.run(renderFreePageShellHtml({ title: 't', problemText: 'p', pageHtml: goodPage }))
    badCount.dispatch(badCount.frameWindow, JSON.stringify({ type: 'learna-page:ready', stageCount: 'abc' }))
    expect(badCount.elements.pagefail.style.display).toBe('block')
    expect(badCount.elements.next.disabled).toBe(true)

    const errorPage = makeShellEnv()
    errorPage.run(renderFreePageShellHtml({ title: 't', problemText: 'p', pageHtml: goodPage }))
    const longReason = '错'.repeat(PAGE_ERROR_MAX_CHARS + 50)
    errorPage.dispatch(errorPage.frameWindow, JSON.stringify({ type: 'learna-page:error', message: longReason }))
    expect(errorPage.elements.pagefail.style.display).toBe('block')
    expect(errorPage.elements.pagefail.textContent).toContain('请关闭后重新打开')
    // 错误详情截断，文案总长可控
    expect(errorPage.elements.pagefail.textContent.length).toBeLessThan(PAGE_ERROR_MAX_CHARS + 40)

    const timeout = makeShellEnv()
    timeout.run(renderFreePageShellHtml({ title: 't', problemText: 'p', pageHtml: goodPage }))
    timeout.fireReadyTimeout()
    expect(timeout.elements.pagefail.style.display).toBe('block')
    expect(timeout.elements.auto.disabled).toBe(true)
  })

  it('自动讲解：点开时顺手开声、逐幕推进到最后一幕停', () => {
    const env = readyShell(3)
    env.elements.auto.click()
    expect(env.elements.soundBtn.textContent).toContain('声音：开')
    // stepAuto 立即推进了一步（go(1)），后续靠定时器
    expect(JSON.parse(env.framePosts[env.framePosts.length - 1]).stage).toBe(1)
  })
})

describe('引导脚本（node:vm 冒烟）', () => {
  it('加载后报「有几幕」；readyState 未完成就等 load 事件', () => {
    const done = makeFrameEnv({ learnaStages: () => 4 })
    expect(done.posts).toHaveLength(1)
    expect(JSON.parse(done.posts[0])).toEqual({ type: 'learna-page:ready', stageCount: 4 })

    const pending = makeFrameEnv({ readyState: 'loading', learnaStages: () => 2 })
    expect(pending.posts).toHaveLength(0)
    for (const handler of pending.loadListeners()) handler({ source: undefined, data: undefined })
    expect(JSON.parse(pending.posts[0]).stageCount).toBe(2)
  })

  it('内页高度只接收可信来源且钳制范围', () => {
    const env = makeShellEnv()
    env.run(renderFreePageShellHtml({ title: '标题', problemText: '题面', pageHtml: '<html></html>' }))
    env.dispatch({}, { type: 'learna-page:height', height: 800 })
    expect(env.elements.page.style.height).toBeUndefined()
    env.dispatch(env.frameWindow, { type: 'learna-page:height', height: 800 })
    expect(env.elements.page.style.height).toBe('800px')
    env.dispatch(env.frameWindow, { type: 'learna-page:height', height: 99999 })
    expect(env.elements.page.style.height).toBe('1200px')
    env.dispatch(env.frameWindow, { type: 'learna-page:height', height: -1 })
    expect(env.elements.page.style.height).toBe('300px')
    env.dispatch(env.frameWindow, { type: 'learna-page:height', height: '900' })
    expect(env.elements.page.style.height).toBe('300px')
  })

  it('播放入口优先于即时检查入口，并返回字幕', () => {
    const calls: string[] = []
    const env = makeFrameEnv({
      learnaGo: (index) => { calls.push(`go:${index}`); return '检查字幕' },
      learnaPlay: (index) => { calls.push(`play:${index}`); return '播放字幕' },
    })
    env.dispatch(env.parent, { type: 'learna-page:go', stage: 1 })
    expect(calls).toEqual(['play:1'])
    expect(JSON.parse(env.posts.at(-1)!)).toMatchObject({ type: 'learna-page:caption', stage: 1, text: '播放字幕' })
  })

  it('只听父窗口的 go：调 learnaGo 并回传字幕；外来来源不理；learnaGo 抛错报 error', () => {
    const calls: number[] = []
    const env = makeFrameEnv({ learnaStages: () => 2, learnaGo: (i) => { calls.push(i); return `字幕${i}` } })
    env.dispatch(env.parent, JSON.stringify({ type: 'learna-page:go', stage: 1 }))
    expect(calls).toEqual([1])
    expect(JSON.parse(env.posts[env.posts.length - 1])).toEqual({ type: 'learna-page:caption', stage: 1, text: '字幕1' })

    const before = env.posts.length
    env.dispatch({ postMessage() {} }, JSON.stringify({ type: 'learna-page:go', stage: 0 }))
    expect(env.posts).toHaveLength(before)
    expect(calls).toEqual([1])

    const failing = makeFrameEnv({ learnaStages: () => 1, learnaGo: () => { throw new Error('页面炸了') } })
    failing.dispatch(failing.parent, JSON.stringify({ type: 'learna-page:go', stage: 0 }))
    const last = JSON.parse(failing.posts[failing.posts.length - 1])
    expect(last.type).toBe('learna-page:error')
    expect(last.message).toContain('页面炸了')
  })

  it('页面出错（error / unhandledrejection）报给外壳', () => {
    const env = makeFrameEnv({ learnaStages: () => 1 })
    env.fireWindowEvent('error', { message: 'ReferenceError: x is not defined' })
    expect(JSON.parse(env.posts[env.posts.length - 1])).toEqual({
      type: 'learna-page:error',
      message: 'ReferenceError: x is not defined',
    })
    env.fireWindowEvent('unhandledrejection', { reason: { code: 7 } })
    const last = JSON.parse(env.posts[env.posts.length - 1])
    expect(last.type).toBe('learna-page:error')
    expect(last.message).toContain('Promise 被拒绝')
  })
})
