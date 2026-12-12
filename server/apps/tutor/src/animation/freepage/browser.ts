/**
 * 无头浏览器接入（S23 步 4）：解析可执行文件、起 playwright-core、按并发与超时上限跑翻幕检查。
 * 浏览器来源三种（拍板 #4 的前置）：环境变量 TUTOR_FREE_PAGE_BROWSER → Playwright 自带（注册表路径）→ 系统常见路径。
 * 找不到可执行文件或启动失败都抛 FreePageBrowserUnavailableError，由自由页道按「冒烟不过」处理。
 * 采集逻辑（route 拦截、逐幕 evaluate）移植研究代码 gen-check.mjs 的 runtimeChecks，规则不变。
 */
import { existsSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { MAX_STAGES } from './static-checks'
import type { FreePageRuntime } from './runtime-checks'
import { FreePageBrowserUnavailableError } from './freepage-lane'

/** 系统常见 Chromium/Chrome 路径：Linux 镜像（/usr/bin/*）在前，macOS 开发机在后。 */
const SYSTEM_BROWSER_PATHS = [
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/snap/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
]

/**
 * 按三种来源解析浏览器可执行文件，取第一个真实存在的路径。
 * 只探测文件存在性，不真启动（启动失败在 runner 首用时抛错，避免装配期就拖慢服务启动）。
 */
export function resolveBrowserExecutable(env: Record<string, string | undefined>): string | null {
  const candidates: string[] = []
  const fromEnv = env.TUTOR_FREE_PAGE_BROWSER?.trim()
  if (fromEnv) {
    candidates.push(fromEnv)
  }
  // Playwright 自带：注册表路径（浏览器没下载时路径不存在，自然落到下一来源）
  try {
    const registryPath = chromium.executablePath()
    if (registryPath) {
      candidates.push(registryPath)
    }
  } catch {
    // 注册表抛错（没下载过浏览器）就当没有这一来源
  }
  candidates.push(...SYSTEM_BROWSER_PATHS)
  for (const candidate of candidates) {
    if (candidate && existsSync(candidate)) {
      return candidate
    }
  }
  return null
}

export interface FreePageBrowserLimits {
  /** 同时翻幕检查的页面上限；模型调用一次一个页面，2 够用。 */
  concurrency: number
  /** 起浏览器的超时（首次启动要拉起整个 Chromium）。 */
  launchTimeoutMs: number
  /** 单页检查的总超时（含加载、逐幕 evaluate 与幕间等待）。 */
  runTimeoutMs: number
}

export const DEFAULT_BROWSER_LIMITS: FreePageBrowserLimits = {
  concurrency: 2,
  launchTimeoutMs: 15_000,
  runTimeoutMs: 20_000,
}

/** 研究原型的幕间等待：翻幕后给脚本一点时间画完（ResizeObserver/transition），再采集画面。 */
const SETTLE_AFTER_LOAD_MS = 250
const SETTLE_AFTER_GO_MS = 120
/** 播放入口可能异步报错；短暂观察真实播放，不把截图变化当成语义正确。 */
const OBSERVE_AFTER_PLAY_MS = 500

// 页面侧的代码用字符串表达式传给 evaluate：tutor 的 tsconfig 没有 DOM lib，函数式回调里写
// document/window 编不过；字符串里的代码与研究原型 gen-check.mjs 逐行一致。
const PAGE_FACTS_SCRIPT = `document.getElementById('learna-facts')?.textContent ?? ''`

const STAGE_COUNT_SCRIPT = `(() => {
  try {
    const count = window.learnaStages?.()
    return Number.isInteger(count) ? count : null
  } catch (error) {
    return null
  }
})()`

const CAPTION_FN = (index: number) => `(i => {
  const value = window.learnaGo?.(i)
  return typeof value === 'string' ? value : String(value ?? '')
})(${index})`

/** STAGE_VIEW_SCRIPT 在页面里采集到的单幕画面数据（形状对齐 FreePageStageView 去掉 index/caption）。 */
interface StageViewFromPage {
  svg: boolean
  svgHtml: string
  texts: string[]
  shapes: number
  paintedRatio: number
  outOfBounds: string[]
}

const STAGE_VIEW_SCRIPT = `(() => {
  const svg = document.querySelector('svg')
  if (!svg) {
    return { svg: false, svgHtml: '', texts: [], shapes: 0, paintedRatio: 0, outOfBounds: [] }
  }
  const svgBox = svg.getBoundingClientRect()
  let painted = 0
  let shapes = 0
  const texts = []
  const outOfBounds = []
  // 画布本身若比窄屏更宽，图形即使在 viewBox 内也会被手机视口裁掉。
  if (svgBox.left < -1 || svgBox.right > window.innerWidth + 1) {
    outOfBounds.push('svg 超出手机视口')
  }
  for (const element of svg.querySelectorAll('*')) {
    const style = getComputedStyle(element)
    const box = element.getBoundingClientRect()
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0 || box.width === 0 || box.height === 0) {
      continue
    }
    const tag = element.tagName.toLowerCase()
    if (['text', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'path', 'use'].includes(tag) &&
        (box.left < svgBox.left - 1 || box.top < svgBox.top - 1 || box.right > svgBox.right + 1 || box.bottom > svgBox.bottom + 1) &&
        outOfBounds.length < 20) {
      outOfBounds.push(tag + (tag === 'text' ? ': ' + element.textContent.trim().slice(0, 60) : ''))
    }
    if (tag === 'text') {
      if (element.textContent.trim()) {
        texts.push(element.textContent)
      }
    } else if (['rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'path', 'use'].includes(tag)) {
      const filled = style.fill !== 'none'
      const stroked = style.stroke !== 'none' && style.stroke !== ''
      if (filled || stroked) {
        shapes += 1
        painted += Math.min(box.width * box.height, svgBox.width * svgBox.height)
      }
    }
  }
  const stageArea = svgBox.width * svgBox.height || 1
  return { svg: true, svgHtml: svg.innerHTML, texts, shapes, paintedRatio: painted / stageArea, outOfBounds }
})()`

export interface FreePageBrowserRunner {
  run(html: string): Promise<FreePageRuntime>
  /** 服务关停时释放浏览器进程；没起过浏览器时是空操作。 */
  close(): Promise<void>
}

/**
 * 用指定可执行文件起受控浏览器：单实例懒启动复用（起一次约一秒，不能每页都起），
 * 每次检查用独立 context 隔离，并发用信号量卡住，整页检查套超时。
 */
export function createPlaywrightRunner(
  executablePath: string,
  limits: Partial<FreePageBrowserLimits> = {},
): FreePageBrowserRunner {
  const settings: FreePageBrowserLimits = { ...DEFAULT_BROWSER_LIMITS, ...limits }
  let browser: import('playwright-core').Browser | null = null
  let launching: Promise<import('playwright-core').Browser> | null = null
  let active = 0
  // 信号量：挂起中的 waiter 队列，active 到上限时排队等前一个释放。
  const waiters: (() => void)[] = []

  async function acquire(): Promise<void> {
    if (active < settings.concurrency) {
      active += 1
      return
    }
    await new Promise<void>((resolve) => waiters.push(resolve))
    active += 1
  }

  function release(): void {
    active -= 1
    const next = waiters.shift()
    if (next) {
      next()
    }
  }

  async function ensureBrowser(): Promise<import('playwright-core').Browser> {
    if (browser) {
      return browser
    }
    if (!launching) {
      // 容器里常以 root 跑，必须 --no-sandbox；--disable-dev-shm-usage 防 /dev/shm 太小崩页。
      launching = chromium
        .launch({
          executablePath,
          headless: true,
          timeout: settings.launchTimeoutMs,
          args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
        })
        .then((launched) => {
          browser = launched
          return launched
        })
        .catch((error: unknown) => {
          launching = null
          throw new FreePageBrowserUnavailableError(
            `浏览器 ${executablePath} 启动失败：${error instanceof Error ? error.message : String(error)}`,
          )
        })
    }
    return launching
  }

  return {
    async run(html: string): Promise<FreePageRuntime> {
      await acquire()
      let context: import('playwright-core').BrowserContext | null = null
      try {
        const instance = await ensureBrowser()
        // context 在这里建、finally 里关：检查超时或页面死循环时把页面杀掉，不留转圈圈的泄漏。
        // 按窄屏手机检查，否则固定宽度 SVG 在桌面视口正常、进手机后却会被裁切。
        context = await instance.newContext({ viewport: { width: 320, height: 560 } })
        return await withTimeout(checkPage(context, html), settings.runTimeoutMs, `翻幕检查超时（${settings.runTimeoutMs}ms）`)
      } finally {
        if (context) {
          await context.close().catch(() => undefined)
        }
        release()
      }
    },
    async close(): Promise<void> {
      if (browser) {
        const closing = browser
        browser = null
        launching = null
        await closing.close()
      }
    },
  }
}

/** 带超时地跑一个 promise；超时抛普通 Error（页面问题，走重写），起浏览器失败才抛 BrowserUnavailable。 */
async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), timeoutMs)
  })
  // 输的一方（超时后页面还在跑，随后因杀页而拒绝）要有人接住，别变成 unhandled rejection。
  promise.catch(() => undefined)
  try {
    return await Promise.race([promise, timeout])
  } finally {
    clearTimeout(timer)
  }
}

/** 在一个独立 context 里加载页面并逐幕采集（gen-check.mjs runtimeChecks 的移植）；context 由调用方建和关。 */
async function checkPage(context: import('playwright-core').BrowserContext, html: string): Promise<FreePageRuntime> {
  const pageErrors: string[] = []
  const requests: string[] = []
  // 检查页一律零外链（静态检查也拦），route 兜底把任何请求拦下并记录，双保险。
  await context.route('**/*', (route) => {
    requests.push(route.request().url())
    return route.abort()
  })
  const page = await context.newPage()
  page.on('pageerror', (error) => pageErrors.push(String(error.message).slice(0, 200)))
  page.on('console', (message) => {
    if (message.type() === 'error') {
      pageErrors.push(message.text().slice(0, 200))
    }
  })
  await page.setContent(html, { waitUntil: 'load' })
  await page.waitForTimeout(SETTLE_AFTER_LOAD_MS)

  const pageFactsRaw = await page.evaluate<string>(PAGE_FACTS_SCRIPT)
  const stageCount = await page.evaluate<number | null>(STAGE_COUNT_SCRIPT)
  const stages: FreePageRuntime['stages'] = []
  if (stageCount !== null) {
    // 幕数异常大时只多翻几幕取证，不陪着页面耗时间。
    const count = Math.min(stageCount, MAX_STAGES + 2)
    for (let index = 0; index < count; index += 1) {
      let caption = ''
      try {
        caption = await page.evaluate<string>(CAPTION_FN(index))
      } catch (error) {
        pageErrors.push(`learnaGo(${index}) 报错：${error instanceof Error ? String(error.message).slice(0, 160) : String(error)}`)
      }
      await page.waitForTimeout(SETTLE_AFTER_GO_MS)
      const view = await page.evaluate<StageViewFromPage>(STAGE_VIEW_SCRIPT)
      stages.push({ index, caption, ...view })
    }
  }
  // 检查入口只画终态，播放入口可能另有定时器或逐帧代码，必须单独运行并收集错误。
  if (stageCount !== null && await page.evaluate<boolean>('typeof window.learnaPlay === "function"')) {
    const count = Math.min(stageCount, MAX_STAGES + 2)
    for (let index = 0; index < count; index += 1) {
      try {
        await page.evaluate(`window.learnaPlay(${index})`)
        await page.waitForTimeout(OBSERVE_AFTER_PLAY_MS)
      } catch (error) {
        pageErrors.push(`learnaPlay(${index}) 报错：${error instanceof Error ? String(error.message).slice(0, 160) : String(error)}`)
      }
    }
  }
  return { pageErrors, requests, pageFactsRaw, stageCount, stages }
}
