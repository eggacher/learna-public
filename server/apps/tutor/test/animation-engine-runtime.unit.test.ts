/**
 * 引擎插件运行时冒烟（Node VM 内直接执行内嵌 JS）：DOM/ctx 用桩替身。
 *
 * 模板插件是从打样移植的富视觉代码，单测跑不到浏览器，这里把关键流程
 * （建场景 → 进幕 → 自动讲解逐只换兔 / 吸吸附补间 → 结论幕）真实跑一遍，
 * 抓的是「语法对但逻辑错」的问题（undefined 变量、写不存在的 chip、流程断链）。
 * 浏览器级体验问题留给 D 步真机走查。
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import * as vm from 'node:vm'
import type { SceneScript } from '@learna/contracts'
import { renderSceneHtml } from '../src/animation/engine-shell'
import { buildChickenRabbitScript } from '../src/animation/templates/chicken-rabbit'
import { buildGeneralHorseScript } from '../src/animation/templates/general-horse'
import { buildFractionTelescopeScript } from '../src/animation/templates/fraction-telescope'

const here = dirname(fileURLToPath(import.meta.url))
const pluginDir = join(here, '../src/animation/plugins')

function loadPluginJs(filename: string): string {
  const source = readFileSync(join(pluginDir, filename), 'utf8')
  const start = source.indexOf('`')
  const end = source.lastIndexOf('`')
  if (start < 0 || end <= start) throw new Error(`插件文件里找不到 JS 模板串：${filename}`)
  return source.slice(start + 1, end)
}

interface ElementStub {
  id: string
  innerHTML: string
  textContent: string
  className: string
  style: Record<string, string>
  attrs: Map<string, string>
  setAttribute(key: string, value: string): void
  getAttribute(key: string): string | null
  addEventListener(): void
}

function makeElement(id: string): ElementStub {
  const element: ElementStub = {
    id,
    innerHTML: '',
    textContent: '',
    className: '',
    style: {},
    attrs: new Map(),
    setAttribute(key, value) {
      element.attrs.set(key, value)
    },
    getAttribute(key) {
      return element.attrs.get(key) ?? null
    },
    addEventListener() {},
  }
  return element
}

interface RecordedCtx {
  narratives: string[]
  primary: string[]
  chips: Map<string, string>
  conclusions: string[]
  gotoCalls: number[]
  params: Record<string, number>
  autoMode: boolean
}

function makeVmContext(script: SceneScript) {
  const elements = new Map<string, ElementStub>()
  const recorded: RecordedCtx = { narratives: [], primary: [], chips: new Map(), conclusions: [], gotoCalls: [], params: { ...script.params }, autoMode: false }
  const svg = makeElement('scene')

  const ctxStub = {
    scene: svg,
    params: recorded.params,
    setNarrative(html: string) {
      recorded.narratives.push(html)
    },
    showConclusion(html: string) {
      if (html) recorded.conclusions.push(html)
    },
    setPrimary(label: string, disabled: boolean) {
      recorded.primary.push(disabled ? `disabled:${label}` : label)
    },
    setChipValue(id: string, text: string) {
      recorded.chips.set(id, text)
    },
    setChipClass() {},
    showChip() {},
    showDragHint() {},
    setSliderLabel() {},
    setSliderBounds(param: string, min: number, max: number) {
      const value = Math.max(min, Math.min(max, recorded.params[param]))
      if (recorded.params[param] !== value) recorded.params[param] = value
    },
    speakDirect() {},
    waitSpeak() {
      return Promise.resolve()
    },
    isAuto() {
      return recorded.autoMode
    },
    cancelled() {
      return !recorded.autoMode
    },
    stopAuto() {
      recorded.autoMode = false
    },
    sleep() {
      return Promise.resolve()
    },
    gotoStage(index: number) {
      recorded.gotoCalls.push(index)
    },
    getFigures: () => Object.fromEntries(script.figures.map((figure) => [figure.id, { ...figure }])),
    isHidden: () => false,
    setViewBox() {},
  }

  const sandbox: Record<string, unknown> = {
    document: {
      getElementById: (id: string) => {
        if (!elements.has(id)) elements.set(id, makeElement(id))
        return elements.get(id)
      },
      createElement: () => makeElement(`created-${elements.size}`),
      head: { appendChild() {} },
    },
    ctx: ctxStub,
    SCENE: script,
    performance: { now: () => fakeClock.now },
    requestAnimationFrame(callback: (now: number) => void) {
      fakeClock.now += 1000
      callback(fakeClock.now)
      return 1
    },
    cancelAnimationFrame() {},
    console,
    Promise,
    Math,
    JSON,
  }
  /* 插件统一走 window.xxx 引用浏览器全局，沙箱里让 window 指向全局对象本身 */
  sandbox.window = sandbox
  const fakeClock = { now: 0 }
  const context = vm.createContext(sandbox)
  return { context, recorded, svg, ctxStub, fakeClock }
}

function runPlugin(script: SceneScript, pluginJs: string) {
  const { context, recorded, svg } = makeVmContext(script)
  vm.runInContext(pluginJs, context)
  const plugin = vm.runInContext('window.__LEARNA_PLUGIN__', context) as Record<string, (...args: unknown[]) => unknown>
  return { plugin, recorded, svg }
}

function makeBeat(auto: boolean, narration: string) {
  return {
    narration,
    isAuto: () => auto,
    cancelled: () => false,
    speakAndWait: () => Promise.resolve(),
    sleep: () => Promise.resolve(),
  }
}

describe('鸡兔同笼插件运行时冒烟', () => {
  const script = buildChickenRabbitScript({ heads: 8, legs: 22 }, '笼子里鸡和兔共 8 个头 22 只脚', 'fp')

  it('build 画出 8 只鸡，进第 0 幕后 chips 就位', () => {
    const { plugin, recorded, svg } = runPlugin(script, loadPluginJs('chicken-rabbit-plugin.ts'))
    plugin.build()
    expect(svg.innerHTML).toContain('animal-7')
    expect(svg.innerHTML).not.toContain('rabbitShape') // 内部函数不泄漏到标记里
    void plugin.enterStage(0, makeBeat(false, script.stages[0].narration))
    expect(recorded.chips.get('headCount')).toBe('8')
  })

  it('自动讲解跑完第 3 幕：逐只换兔到兔数，第 4 幕出结论', async () => {
    const { plugin, recorded } = runPlugin(script, loadPluginJs('chicken-rabbit-plugin.ts'))
    plugin.build()
    const stages = script.stages
    for (let index = 0; index < stages.length; index++) {
      recorded.autoMode = true
      await plugin.enterStage(index, makeBeat(true, stages[index].narration))
    }
    const rabbits = (22 - 8 * 2) / 2
    expect(recorded.chips.get('swapCount')).toBe(String(rabbits))
    expect(recorded.chips.get('legTotal')).toBe('22')
    expect(recorded.conclusions.join('')).toContain(`兔 ${rabbits} 只`)
  })

  it('手动模式第 3 幕逐次点按换兔，换满后跳第 4 幕', async () => {
    const { plugin, recorded } = runPlugin(script, loadPluginJs('chicken-rabbit-plugin.ts'))
    plugin.build()
    await plugin.enterStage(3, makeBeat(false, script.stages[3].narration))
    const rabbits = (22 - 16) / 2
    for (let swap = 0; swap < rabbits; swap++) {
      expect(plugin.onPrimary()).toBe(false)
    }
    expect(recorded.chips.get('swapCount')).toBe(String(rabbits))
    expect(plugin.onPrimary()).toBe(false)
    expect(recorded.gotoCalls).toEqual([4])
  })

  it('头数滑到最小后脚数被钳进新域，重算不出负兔数', async () => {
    const { plugin, recorded } = runPlugin(script, loadPluginJs('chicken-rabbit-plugin.ts'))
    plugin.build()
    plugin.onParamChange('heads', 4)
    expect(recorded.params.legs).toBe(16) // 22 钳到 [2×4, 4×4] 的上界
    await plugin.enterStage(2, makeBeat(false, script.stages[2].narration))
    expect(recorded.narratives.join('')).not.toContain('-2')
  })
})

describe('将军饮马插件运行时冒烟', () => {
  const script = buildGeneralHorseScript('将军饮马题面', 'fp')

  it('build 画出河、路径与帐篷', () => {
    const { plugin, svg } = runPlugin(script, loadPluginJs('general-horse-plugin.ts'))
    plugin.build()
    expect(svg.innerHTML).toContain('segAP')
    expect(svg.innerHTML).toContain('gPStar')
  })

  it('自动模式第 3 幕：吸附补间跑完落在 P*，视觉进第 4 幕且只讲一遍', async () => {
    const { plugin, recorded } = runPlugin(script, loadPluginJs('general-horse-plugin.ts'))
    plugin.build()
    // 先走到第 2 幕（P* 已展示），再进第 3 幕自动吸附
    await plugin.enterStage(2, makeBeat(true, script.stages[2].narration))
    recorded.autoMode = true
    const stage4Before = recorded.narratives.length
    await plugin.enterStage(3, makeBeat(true, script.stages[3].narration))
    // 吸附完成后自动模式只做视觉切换（renderStage(4)），不产生 goto 调用（留给引擎循环推进）
    expect(recorded.gotoCalls).toEqual([])
    // 第 3 幕讲稿 + 吸附完成后第 4 幕视觉，各一次
    expect(recorded.narratives.length).toBe(stage4Before + 2)
    expect(recorded.primary.at(-1)).toBe('换个位置再试试')
  })

  it('手动模式第 2 幕点按：吸附并经引擎进第 4 幕', async () => {
    const { plugin, recorded } = runPlugin(script, loadPluginJs('general-horse-plugin.ts'))
    plugin.build()
    await plugin.enterStage(2, makeBeat(false, script.stages[2].narration))
    recorded.autoMode = false
    expect(plugin.onPrimary()).toBe(false)
    expect(recorded.gotoCalls).toEqual([4])
  })
})

describe('通用插件运行时冒烟（auto 道词汇表）', () => {
  it('每幕显示讲解文字和正确的推进按钮，避免静音时整块空白', async () => {
    const script = buildGeneralHorseScript('题面', 'fp')
    const { plugin, recorded } = runPlugin(script, loadPluginJs('generic-plugin.ts'))
    plugin.build()
    await plugin.enterStage(0, makeBeat(false, '观察分母中的两个数'))
    expect(recorded.narratives.at(-1)).toContain('观察分母中的两个数')
    expect(recorded.primary.at(-1)).not.toBe('开始 →')
    await plugin.enterStage(script.stages.length - 1, makeBeat(false, '最后一步'))
    expect(recorded.narratives.at(-1)).toContain('最后一步')
  })

  it('分数裂项模板可实际绘出算式与相消线', async () => {
    const script = buildFractionTelescopeScript({ start: 2, end: 3 }, '1/(2×3) + 1/(3×4)', 'fp')
    const { plugin, svg, recorded } = runPlugin(script, loadPluginJs('generic-plugin.ts'))
    plugin.build()
    expect(svg.innerHTML).toContain('第一项：1/2 − 1/3')
    expect(svg.innerHTML).toContain('fig-cancel')
    expect(svg.innerHTML).toContain('相消后：1/2 − 1/4 = 1/4')
    await plugin.enterStage(0, makeBeat(false, script.stages[0].narration))
    expect(recorded.narratives.at(-1)).toContain('相邻整数')
  })

  it('模型讲解词按纯文本转义，不能注入 HTML', async () => {
    const script = buildGeneralHorseScript('题面', 'fp')
    const { plugin, recorded } = runPlugin(script, loadPluginJs('generic-plugin.ts'))
    plugin.build()
    await plugin.enterStage(0, makeBeat(false, '<img src=x onerror=alert(1)>'))
    expect(recorded.narratives.at(-1)).toBe('&lt;img src=x onerror=alert(1)&gt;')
  })

  it('按 figures 渲染点与线段，enterStage 自动读讲解词', async () => {
    const script = buildGeneralHorseScript('题面', 'fp')
    const { plugin, svg } = runPlugin(script, loadPluginJs('generic-plugin.ts'))
    plugin.build()
    expect(svg.innerHTML).toContain('fig-A')
    await plugin.enterStage(0, makeBeat(true, script.stages[0].narration))
    expect(plugin.onPrimary()).toBe(true)
  })
})

describe('引擎壳产物冒烟', () => {
  it('渲染 HTML 的脚本块拼接顺序正确（数据 → 引擎 → 插件 → 启动）', () => {
    const html = renderSceneHtml(buildChickenRabbitScript({ heads: 8, legs: 22 }, '题面', 'fp'))
    const dataAt = html.indexOf('__LEARNA_SCENE__')
    const pluginAt = html.indexOf('__LEARNA_PLUGIN__')
    expect(dataAt).toBeGreaterThan(0)
    expect(pluginAt).toBeGreaterThan(dataAt)
  })
})
