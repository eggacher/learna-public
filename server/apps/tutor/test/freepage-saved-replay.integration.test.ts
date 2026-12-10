/** S23 乙档离线重放：已保存的合成模型结果经真实浏览器与自由页道，不再调用模型。 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createPlaywrightRunner, resolveBrowserExecutable } from '../src/animation/freepage/browser'
import { createFreePageLane, type FreePageArtifactStore } from '../src/animation/freepage/freepage-lane'
import type { FreePageReadyPage } from '../src/animation/artifact-store'

interface SavedResult {
  label: string
  value?: string
  expr?: string
  final?: boolean
  resultId?: string
}

interface SavedPage {
  visualizable: boolean
  title: string
  html: string
  facts: { givens: unknown[]; results: SavedResult[] }
}

interface SavedManifest {
  problems: { id: string; text: string }[]
}

/** 合成数据已入库；只供测试，解析后的形状由既有检查继续验证。 */
function readSaved<T>(name: string): T {
  const directory = resolve(process.cwd(), '../../../docs/research/S23-乙档真实道复测-结果')
  return JSON.parse(readFileSync(resolve(directory, name), 'utf8')) as T
}

class ReplayStore implements FreePageArtifactStore {
  status = 'GENERATING'
  issues: string[] = []

  async claimOrCreate() {
    return { kind: 'CLAIMED' as const, artifactId: 'offline-replay' }
  }

  async markReadyFreePage(_artifactId: string, _fingerprint: string, _snapshot: string, _page: FreePageReadyPage) {
    this.status = 'READY'
  }

  async markAbandoned(_artifactId: string, issues: string[]) {
    this.status = 'ABANDONED'
    this.issues = issues
  }
}

/** 通过真实道入口重放原始响应；修改只存在测试内存，不写回样片。 */
async function replay(id: string, first: SavedPage, rewritten: SavedPage) {
  const executable = resolveBrowserExecutable({})
  if (!executable) {
    throw new Error('没有可用浏览器')
  }
  const manifest = readSaved<SavedManifest>('manifest.json')
  const problem = manifest.problems.find((item) => item.id === id)
  if (!problem) {
    throw new Error(`找不到合成题 ${id}`)
  }
  const solved = readSaved<unknown>(`${id}-1-solve.json`)
  const store = new ReplayStore()
  const runner = createPlaywrightRunner(executable)
  try {
    const lane = createFreePageLane(async (tag) => {
      if (tag === 'solve') {
        return solved
      }
      return tag === 'write' ? first : rewritten
    }, store, (html) => runner.run(html), 'offline-replay')
    const result = await lane.generate(problem.text)
    return { result, store }
  } finally {
    await runner.close()
  }
}

describe('S23 乙档：保存的真实合成模型结果离线重放', () => {
  it('Q02 原始两版缺最终编号和标记：不出卡', async () => {
    const first = readSaved<SavedPage>('Q02-2-write.json')
    const rewritten = readSaved<SavedPage>('Q02-3-rewrite.json')
    const { result, store } = await replay('Q02', first, rewritten)
    expect(result.ok).toBe(false)
    expect(store.status).toBe('ABANDONED')
    expect(store.issues.join('；')).toContain('缺少最终结果')
  }, 30_000)

  it('Q02 仅在内存手工补齐对应编号和 final：保留原图，可走完整道出卡', async () => {
    const page = readSaved<SavedPage>('Q02-2-write.json')
    const corrected: SavedPage = {
      ...page,
      facts: { ...page.facts, results: page.facts.results.map((entry, index) => ({
        ...entry, resultId: `result-${index + 1}`, final: true,
      })) },
    }
    const { result, store } = await replay('Q02', corrected, corrected)
    expect(result.ok).toBe(true)
    expect(store.status).toBe('READY')
  }, 30_000)

  it('W01 即使手工补编号名称，近似 154 也不能替代精确 49π', async () => {
    const page = readSaved<SavedPage>('W01-2-write.json')
    const corrected: SavedPage = {
      ...page,
      facts: { ...page.facts, results: page.facts.results.map((entry) => entry.final
        ? { ...entry, label: '圆面积', resultId: 'result-1' }
        : entry) },
    }
    const { result, store } = await replay('W01', corrected, corrected)
    expect(result.ok).toBe(false)
    expect(store.issues.join('；')).toContain('与程序复算不一致')
  }, 30_000)

  it('F02 只手工补编号名称仍因原字幕缺 4/6 拦截；补明确字幕后通过', async () => {
    const page = readSaved<SavedPage>('F02-3-rewrite.json')
    const bound: SavedPage = {
      ...page,
      facts: { ...page.facts, results: page.facts.results.map((entry) => entry.final
        ? { ...entry, label: '最后结果', resultId: 'result-1' }
        : entry) },
    }
    const failed = await replay('F02', bound, bound)
    expect(failed.result.ok).toBe(false)
    expect(failed.store.issues.join('；')).toContain('4/6')

    const text = '涂色的 4 份就是 2/3。'
    expect(bound.html).toContain(text)
    const corrected: SavedPage = { ...bound, html: bound.html.replace(text, '涂色的 4 份就是 6分之4，也就是 2/3。') }
    const passed = await replay('F02', corrected, corrected)
    expect(passed.result.ok).toBe(true)
  }, 30_000)
})
