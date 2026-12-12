/**
 * 无头浏览器集成冒烟（S23 步 4）：真起 playwright-core，把替身样片页走完整自由页道编排。
 * 拍板 #4：起不了浏览器等于冒烟不过——这里解析不出浏览器就直接判失败（不留跳过后门）。
 * 覆盖：解析三种来源能落到真实文件；单页翻幕检查通过；并发上限下两页都能跑完；起不了的 runner 抛专用错误。
 */
import { describe, expect, it } from 'vitest'
import { existsSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { resolveBrowserExecutable, createPlaywrightRunner, DEFAULT_BROWSER_LIMITS } from '../src/animation/freepage/browser'
import { FreePageBrowserUnavailableError, createFreePageLane, type FreePageArtifactClaim, type FreePageArtifactStore } from '../src/animation/freepage/freepage-lane'
import { createFakeFreePageAsk, FAKE_PROBLEM_TEXT, FAKE_FACTS } from '../src/animation/freepage/fake-lane'
import { fakePageSource, FAKE_CAPTIONS } from '../src/animation/freepage/fake-page-source'
import { injectFacts } from '../src/animation/freepage/runtime-checks'
import { renderFreePageShellHtml, FREE_PAGE_FRAME_CSP } from '../src/animation/freepage/free-page-shell'
import type { ArtifactKind, FreePageReadyPage } from '../src/animation/artifact-store'

/** 内存产物仓桩：与编排单测同一套最小行为。 */
class MemoryArtifactStore implements FreePageArtifactStore {
  readonly rows = new Map<string, { artifactId: string; status: 'GENERATING' | 'READY' | 'ABANDONED'; fingerprint: string; page: FreePageReadyPage | null; source: string | null; abandonReasons: string[] }>()

  async claimOrCreate(fingerprint: string, model: string, kind?: ArtifactKind): Promise<FreePageArtifactClaim> {
    void model
    void kind
    const existing = [...this.rows.values()].find((row) => row.fingerprint === fingerprint)
    if (existing && existing.status === 'READY') {
      return {
        kind: 'READY',
        artifactId: existing.artifactId,
        pageMeta: existing.page && { title: existing.page.title, stageCount: existing.page.stageCount, promptVersion: existing.page.promptVersion },
      }
    }
    if (existing && existing.status === 'GENERATING') {
      return { kind: 'IN_FLIGHT', artifactId: existing.artifactId }
    }
    const artifactId = `art-${this.rows.size + 1}`
    this.rows.set(artifactId, { artifactId, status: 'GENERATING', fingerprint, page: null, source: null, abandonReasons: [] })
    return { kind: 'CLAIMED', artifactId }
  }

  async markReadyFreePage(artifactId: string, _fingerprint: string, source: string, page: FreePageReadyPage): Promise<unknown> {
    const row = this.rows.get(artifactId)
    if (row) {
      row.status = 'READY'
      row.source = source
      row.page = page
    }
    return row
  }

  async markAbandoned(artifactId: string, issues: string[]): Promise<void> {
    const row = this.rows.get(artifactId)
    if (row) {
      row.status = 'ABANDONED'
      row.abandonReasons = issues
    }
  }
}

describe('无头浏览器集成冒烟（门禁栈环境）', () => {
  it('AC-S23 三种来源能解析出一个真实存在的浏览器可执行文件（起不了浏览器判不过）', () => {
    const executable = resolveBrowserExecutable({})
    expect(executable, '没找到无头浏览器：请设 TUTOR_FREE_PAGE_BROWSER、装 Playwright 浏览器或系统 Chromium（拍板 #4：起不了浏览器判不过）').toBeTruthy()
    expect(existsSync(executable as string)).toBe(true)
  })

  it('AC-S23 真浏览器跑替身样片页：逐幕采集通过，完整编排出卡', async () => {
    const executable = resolveBrowserExecutable({})
    expect(executable).toBeTruthy()
    const runner = createPlaywrightRunner(executable as string)
    try {
      // 直接跑 runner：页面加载、learnaStages/learnaGo 采集、facts 注入比对全走真浏览器。
      const runtime = await runner.run(injectFacts(fakePageSource(), FAKE_FACTS))
      expect(runtime.pageErrors).toEqual([])
      expect(runtime.requests).toEqual([])
      expect(runtime.stageCount).toBe(3)
      expect(runtime.stages).toHaveLength(3)
      for (const stage of runtime.stages) {
        expect(stage.svg).toBe(true)
        expect(stage.shapes).toBeGreaterThan(0)
        expect(stage.caption.trim()).not.toBe('')
      }

      // 替身第二幕有坐标 650 的多边形，超出 600 宽画布；越界记录但不阻止出卡。
      expect(runtime.stages[1].outOfBounds).toContain('polygon')

      // 完整编排：假 ask + 真 runner，替身样片页应能真出卡。
      const store = new MemoryArtifactStore()
      const lane = createFreePageLane(createFakeFreePageAsk(), store, (html) => runner.run(html), 'fake')
      const result = await lane.generate(FAKE_PROBLEM_TEXT)
      expect(result.ok).toBe(true)
      expect([...store.rows.values()][0].page?.checkReport.outOfBounds).toContainEqual({ stage: 2, what: 'polygon' })
    } finally {
      await runner.close()
    }
  })

  it('AC-S23 播放入口异步报错：终态检查正常也必须记录错误', async () => {
    const executable = resolveBrowserExecutable({})
    expect(executable).toBeTruthy()
    const runner = createPlaywrightRunner(executable as string)
    const html = fakePageSource().replace('</body>', `<script>
      window.learnaPlay = function (index) {
        if (index === 1) {
          setTimeout(function () { throw new Error('播放失败'); }, 50);
        }
        return window.learnaGo(index);
      };
    </script></body>`)
    try {
      const runtime = await runner.run(injectFacts(html, FAKE_FACTS))
      expect(runtime.stages).toHaveLength(3)
      expect(runtime.pageErrors.some((error) => error.includes('播放失败'))).toBe(true)
    } finally {
      await runner.close()
    }
  })

  it('AC-S23 并发上限：两页同时在限内跑完（缺省并发 2）', async () => {
    const executable = resolveBrowserExecutable({})
    expect(executable).toBeTruthy()
    expect(DEFAULT_BROWSER_LIMITS.concurrency).toBe(2)
    const runner = createPlaywrightRunner(executable as string)
    try {
      const html = injectFacts(fakePageSource(), FAKE_FACTS)
      const [first, second] = await Promise.all([runner.run(html), runner.run(html)])
      expect(first.stageCount).toBe(3)
      expect(second.stageCount).toBe(3)
    } finally {
      await runner.close()
    }
  })

  it('AC-S23 浏览器起不来：抛 FreePageBrowserUnavailableError（编排层按冒烟不过处理）', async () => {
    const runner = createPlaywrightRunner('/no/such/browser')
    await expect(runner.run(injectFacts(fakePageSource(), FAKE_FACTS))).rejects.toBeInstanceOf(FreePageBrowserUnavailableError)
  })

  it('AC-S23 完整外壳冒烟：外壳承载替身页面，握手、翻幕、字幕、零外链、沙箱属性全走真浏览器', async () => {
    const executable = resolveBrowserExecutable({})
    expect(executable).toBeTruthy()
    const shellHtml = renderFreePageShellHtml({ title: '梯形面积公式的由来', problemText: FAKE_PROBLEM_TEXT, pageHtml: injectFacts(fakePageSource(), FAKE_FACTS) })
    const browser = await chromium.launch({ executablePath: executable as string, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] })
    try {
      const context = await browser.newContext({ viewport: { width: 640, height: 560 } })
      // 外壳必须零外链：任何请求都拦下并记录（与翻幕检查同一双保险）。
      const requests: string[] = []
      await context.route('**/*', (route) => {
        requests.push(route.request().url())
        return route.abort()
      })
      const page = await context.newPage()
      const pageErrors: string[] = []
      page.on('pageerror', (error) => pageErrors.push(String(error.message).slice(0, 200)))
      await page.setContent(shellHtml, { waitUntil: 'load' })

      // 握手与首幕字幕：外壳收到 ready 后 go(0)，替身页面的第一幕讲解词回到外壳字幕区。
      await page.waitForFunction((expected) => document.getElementById('caption')?.textContent?.includes(expected), FAKE_CAPTIONS[0].slice(0, 12), { timeout: 5000 })
      expect(await page.getAttribute('#page', 'sandbox')).toBe('allow-scripts')
      // 引导脚本已给内嵌框赋了注入过 CSP 的页面
      const srcdoc = await page.evaluate(() => (document.getElementById('page') as HTMLIFrameElement).srcdoc)
      expect(srcdoc).toContain(FREE_PAGE_FRAME_CSP)
      expect(srcdoc).toContain('learna-page:ready')
      expect(await page.getAttribute('#prev', 'disabled')).not.toBeNull()

      // 点下一步：外壳发 go(1)，第二幕字幕上屏，上一步解禁。
      await page.click('#next')
      await page.waitForFunction((expected) => document.getElementById('caption')?.textContent?.includes(expected), FAKE_CAPTIONS[1].slice(0, 12), { timeout: 5000 })
      expect(await page.getAttribute('#prev', 'disabled')).toBeNull()

      expect(pageErrors).toEqual([])
      expect(requests).toEqual([])
    } finally {
      await browser.close()
    }
  })
})
