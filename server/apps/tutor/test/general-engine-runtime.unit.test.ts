/**
 * 通用道两个插件的运行时冒烟：把渲染出的网页里的引擎脚本和插件脚本一起放进 Node 虚拟机真实执行。
 *
 * 与现有模板插件的冒烟不同，这里连引擎一起跑：通用道的插件完全依赖引擎维护的模型
 * （位置、方向、显隐），只跑插件测不到「命令 → 模型 → 画面」这条链。假 DOM 会登记 innerHTML 里的子元素，
 * 断言的是每块的平移与旋转，期望值取自脚本里的命令。
 */
import { describe, expect, it } from 'vitest'
import * as vm from 'node:vm'
import type { SceneScript } from '@learna/contracts'
import { renderSceneHtml } from '../src/animation/engine-shell'
import { buildPiecesScript } from '../src/animation/general/pieces-scene'
import { buildWedgesScript } from '../src/animation/general/wedges-scene'

interface FakeElement {
  id: string
  style: Record<string, string>
  attrs: Map<string, string>
  textContent: string
  innerHTML: string
  className: string
  classList: { add(): void; remove(): void }
  addEventListener(): void
  setAttribute(key: string, value: string): void
  getAttribute(key: string): string | null
  appendChild(child: unknown): unknown
  disabled?: boolean
}

function makeElement(id: string): FakeElement {
  const element: FakeElement = {
    id,
    style: {},
    attrs: new Map(),
    textContent: '',
    innerHTML: '',
    className: '',
    classList: { add() {}, remove() {} },
    addEventListener() {},
    setAttribute(key, value) {
      element.attrs.set(key, value)
    },
    getAttribute(key) {
      return element.attrs.get(key) ?? null
    },
    appendChild(child) {
      return child
    },
  }
  return element
}

function makeHarness(script: SceneScript) {
  const html = renderSceneHtml(script)
  const blocks = [...html.matchAll(/<script>\n([\s\S]*?)\n<\/script>/g)].map((match) => match[1])
  expect(blocks).toHaveLength(4)
  const elements = new Map<string, FakeElement>()
  const element = (id: string): FakeElement => {
    if (!elements.has(id)) {
      elements.set(id, makeElement(id))
    }
    return elements.get(id) as FakeElement
  }
  // 画面元素写入 innerHTML 时，把里面带 id 的子元素登记进来（只认 id，不解析层级）。
  const scene = element('scene')
  let markup = ''
  Object.defineProperty(scene, 'innerHTML', {
    get: () => markup,
    set: (value: string) => {
      markup = value
      for (const match of value.matchAll(/id="([^"]+)"/g)) {
        element(match[1])
      }
    },
  })
  const sandbox: Record<string, unknown> = {
    console,
    Promise,
    Math,
    JSON,
    Number,
    String,
    Array,
    Object,
    setTimeout: (callback: () => void) => {
      callback()
      return 0
    },
    clearTimeout: () => undefined,
    document: {
      getElementById: (id: string) => element(id),
      querySelectorAll: () => [],
      body: {},
    },
  }
  sandbox.window = sandbox
  const context = vm.createContext(sandbox)
  const run = (code: string): unknown => vm.runInContext(code, context)
  for (const block of blocks) {
    run(block)
  }
  return { element, run }
}

const piecesScript = () =>
  buildPiecesScript(
    {
      ok: true,
      actions: [
        { op: 'split', id: 'p', axis: 'x', at: 4 },
        { op: 'place', id: 'p0', turn: 1, x: 0, y: 0 },
        { op: 'place', id: 'p1', turn: 1, x: 3, y: 0 },
      ],
      resets: 0,
    },
    {
      kind: 'pieces',
      question: '横8厘米竖3厘米的纸，中间剪一刀，两块都转个直角，能拼成横6竖4的矩形吗？',
      source: { width: 8, height: 3 },
      target: { width: 6, height: 4 },
      cuts: 1,
      exactCuts: true,
      pieces: null,
      equalPieces: false,
    },
    'f'.repeat(64),
  )

const wedgePoses = (count: number) => Array.from({ length: count }, (_, index) => [index * Math.sin(Math.PI / count), (index % 2) * Math.cos(Math.PI / count), index % 2 ? 180 : 0] as [number, number, number])
const wedgesScript = () =>
  buildWedgesScript(
    {
      ok: true,
      shape: 'arc',
      radius: null,
      stages: [{ count: 8, poses: wedgePoses(8), seams: 7, base: 8 * Math.sin(Math.PI / 8), height: Math.cos(Math.PI / 8), baseOverRadius: 8 * Math.sin(Math.PI / 8), heightOverRadius: Math.cos(Math.PI / 8) }],
    },
    '圆面积',
    'f'.repeat(64),
  )

describe('剪拼插件 + 引擎运行时冒烟', () => {
  it('启动时是一张完整的纸和虚线目标框，碎块都藏着', () => {
    const { element } = makeHarness(piecesScript())
    expect(element('scene').innerHTML).toContain('stroke-dasharray="8 6"')
    expect(element('fig-p').style.opacity).toBe('1')
    expect(element('fig-p0').style.opacity).toBe('0')
    expect(element('spin-p0').style.transform).toBe('rotate(0deg)')
    expect(element('primary').textContent).toContain('下一步')
  })

  it('剪开那幕纸换成两块；拼合那幕两块都转了直角并落到脚本给的位置', () => {
    const script = piecesScript()
    const { element, run } = makeHarness(script)
    run('gotoStage(1, false)')
    expect(element('fig-p').style.opacity).toBe('0')
    expect(element('fig-p0').style.opacity).toBe('1')
    run('gotoStage(2, false)')
    const moves = script.stages[2].commands.filter((command) => command.op === 'movePoint')
    for (const move of moves) {
      if (move.op !== 'movePoint') {
        continue
      }
      expect(element(`fig-${move.target}`).style.transform).toBe(`translate(${move.x}px,${move.y}px)`)
      expect(element(`spin-${move.target}`).style.transform).toBe('rotate(90deg)')
    }
    expect(element('narrative').innerHTML).toContain('其中 2 块转了个直角')
  })

  it('自动讲解从头跑到尾，最后停在结论幕；重来回到整张纸', async () => {
    const script = piecesScript()
    const { element, run } = makeHarness(script)
    // 直接驱动自动讲解：先打开「正在自动播放」，引擎才会逐幕走完。
    run('engine.autoPlaying = true')
    await run('runAuto()')
    expect(element('primary').textContent).toBe('已讲完')
    expect(element('primary').disabled).toBe(true)
    expect(element('narrative').innerHTML).toContain('面积不变')
    run('stopAuto(); PLUGIN.reset()')
    expect(element('fig-p').style.opacity).toBe('1')
    expect(element('fig-p1').style.opacity).toBe('0')
    expect(element('spin-p1').style.transform).toBe('rotate(0deg)')
  })
})

describe('分块重排插件 + 引擎运行时冒烟', () => {
  it('启动时 8 块拼成一个圆（尖端都在圆心）；重排后交错排开，第二块翻了身', () => {
    const script = wedgesScript()
    const { element, run } = makeHarness(script)
    expect(element('scene').innerHTML).toContain('A ')
    expect(element('fig-a0').style.transform).toBe(`translate(${script.figures[0].x}px,${script.figures[0].y}px)`)
    expect(element('spin-a1').style.transform).toBe('rotate(-45deg)')
    run('gotoStage(1, false)')
    const strip = script.stages[1].commands
    const moveOf = (id: string) => strip.find((command) => command.op === 'movePoint' && command.target === id)
    const first = moveOf('a0')
    const second = moveOf('a1')
    if (first?.op !== 'movePoint' || second?.op !== 'movePoint') {
      throw new Error('脚本里缺少移动命令')
    }
    expect(element('fig-a0').style.transform).toBe(`translate(${first.x}px,${first.y}px)`)
    expect(element('fig-a1').style.transform).toBe(`translate(${second.x}px,${second.y}px)`)
    expect(Math.abs(Number(/rotate\(([-\d.]+)deg\)/.exec(element('spin-a1').style.transform)?.[1]))).toBeCloseTo(180, 0)
  })

  it('自动讲解从头跑到尾，结论讲的是 πr²', async () => {
    const { element, run } = makeHarness(wedgesScript())
    run('engine.autoPlaying = true')
    await run('runAuto()')
    expect(element('primary').textContent).toBe('已讲完')
    expect(element('narrative').innerHTML).toContain('πr²')
  })
})
