/**
 * 自由页道编排的单元测试（S23 步 3）：受控替身 ask/runner + 内存产物仓桩，走 createFreePageLane
 * 同一段编排代码，覆盖出卡、复用、四类失败原因与调用预算。
 */
import { describe, expect, it } from 'vitest'
import type { TutorAnimationProgress } from '@learna/contracts'
import { sceneFingerprint } from '../fingerprint'
import {
  createFreePageLane,
  freePageFingerprint,
  FREE_PAGE_CALL_BUDGET,
  FREE_PAGE_MODEL,
  FreePageBrowserUnavailableError,
  type FreePageArtifactClaim,
  type FreePageArtifactStore,
} from './freepage-lane'
import type { FreePageRunner } from './runtime-checks'
import { createFakeFreePageAsk, createFakeRunner, FAKE_PROBLEM_TEXT, type FakeFreePageOptions } from './fake-lane'
import { fakePageSource } from './fake-page-source'
import { FAKE_PAGE_MISMATCH_MARK, FAKE_SOLVE_MISMATCH_MARK, FAKE_UNSOLVABLE_MARK } from './fake-marks'
import { FREE_PAGE_PROMPT_VERSION } from './prompts'
import type { ArtifactKind, FreePageCheckReport, FreePageReadyPage } from '../artifact-store'

/** 内存产物仓桩：只留自由页道窄接口用到的行为。 */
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

  rowByFingerprint(fingerprint: string) {
    return [...this.rows.values()].find((row) => row.fingerprint === fingerprint) ?? null
  }
}

function makeLane(artifacts: MemoryArtifactStore, options: FakeFreePageOptions = {}, runner?: FreePageRunner) {
  return createFreePageLane(createFakeFreePageAsk(options), artifacts, runner ?? createFakeRunner(options), 'fake')
}

/** 步骤表上报的探针：report 交给 generate，事后拿 snapshots 断言步骤表怎么变。 */
function progressProbe(): { snapshots: TutorAnimationProgress[]; report: (progress: TutorAnimationProgress) => Promise<void> } {
  const snapshots: TutorAnimationProgress[] = []
  const report = async (progress: TutorAnimationProgress): Promise<void> => {
    snapshots.push(progress)
  }
  return { snapshots, report }
}

/** 步骤表压成「步骤:状态」列表，断言用。 */
function statusesOf(progress: TutorAnimationProgress | undefined): string[] {
  return progress?.steps.map((step) => `${step.key}:${step.status}`) ?? []
}

/** 探针记下的每一帧步骤表，按上报先后排；用来断言步骤表是怎么一帧帧变的。 */
function tablesOf(probe: { snapshots: TutorAnimationProgress[] }): string[][] {
  return probe.snapshots.map(statusesOf)
}

/** 内容与 expected 相同的那一帧步骤表下标（按值比较）；找不到返回 -1。searchFromEnd 为真时取最后一帧。 */
function indexOfTable(tables: string[][], expected: string[], searchFromEnd = false): number {
  const sameTable = (table: string[]) => JSON.stringify(table) === JSON.stringify(expected)
  if (searchFromEnd) {
    for (let index = tables.length - 1; index >= 0; index -= 1) {
      if (sameTable(tables[index])) {
        return index
      }
    }
    return -1
  }
  return tables.findIndex(sameTable)
}

describe('自由页道编排', () => {
  it('AC-S23 乙档：多个最终答案交换对应对象时必须拦卡', async () => {
    const store = new MemoryArtifactStore()
    const fakeAsk = createFakeFreePageAsk()
    const lane = createFreePageLane(async (tag, input) => {
      if (tag === 'solve') {
        return { answerable: true, results: [
          { label: '拼成的底', value: '14', formula: '4+10', final: true },
          { label: '梯形面积', value: '84', formula: '(4+10)*12/2', final: true },
        ] }
      }
      const answer = await fakeAsk(tag, input)
      if (!answer || typeof answer !== 'object') {
        return answer
      }
      return { ...answer, facts: { givens: [], results: [
        { resultId: 'result-1', label: '拼成的底', value: '84', final: true },
        { resultId: 'result-2', label: '梯形面积', value: '14', final: true },
      ] } }
    }, store, createFakeRunner(), 'fake')

    const result = await lane.generate(FAKE_PROBLEM_TEXT)
    expect(result.ok).toBe(false)
    expect([...store.rows.values()][0].status).toBe('ABANDONED')
  })

  it.each([
    ['缺少编号', [{ label: '梯形的面积', value: '84', final: true }]],
    ['未知编号', [{ label: '梯形的面积', resultId: 'result-9', value: '84', final: true }]],
    ['名称不一致', [{ label: '梯形面积', resultId: 'result-1', value: '84', final: true }]],
    ['重复编号', [{ label: '梯形的面积', resultId: 'result-1', value: '84', final: true }, { label: '梯形的面积', resultId: 'result-1', value: '84', final: true }]],
  ])('AC-S23 乙档：页面最终结果%s时不出卡', async (_label, results) => {
    const store = new MemoryArtifactStore()
    const fakeAsk = createFakeFreePageAsk()
    const lane = createFreePageLane(async (tag, input) => {
      const answer = await fakeAsk(tag, input)
      if (tag === 'solve' || !answer || typeof answer !== 'object') {
        return answer
      }
      return { ...answer, facts: { givens: [], results } }
    }, store, createFakeRunner(), 'fake')

    const result = await lane.generate(FAKE_PROBLEM_TEXT)
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.reason).toContain('最终结果')
    }
  })

  it('AC-S23 乙档：未标 final 的冲突同名结论不能绕过对应检查', async () => {
    const store = new MemoryArtifactStore()
    const fakeAsk = createFakeFreePageAsk()
    const lane = createFreePageLane(async (tag, input) => {
      const answer = await fakeAsk(tag, input)
      if (tag === 'solve' || !answer || typeof answer !== 'object') {
        return answer
      }
      return { ...answer, facts: { givens: [], results: [
        { label: '梯形的面积', resultId: 'result-1', value: '84', final: true },
        { label: '梯形的面积', value: '14' },
      ] } }
    }, store, createFakeRunner(), 'fake')

    const result = await lane.generate(FAKE_PROBLEM_TEXT)
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.reason).toContain('梯形的面积')
    }
  })

  it('AC-S23 乙档：写页面只收到结果编号与名称字段，不发送解题数值或算式字段', async () => {
    const store = new MemoryArtifactStore()
    const fakeAsk = createFakeFreePageAsk()
    let receivedTargets: unknown
    const lane = createFreePageLane(async (tag, input) => {
      if (tag === 'write') {
        receivedTargets = input['最终结果清单']
      }
      return fakeAsk(tag, input)
    }, store, createFakeRunner(), 'fake')

    const result = await lane.generate(FAKE_PROBLEM_TEXT)
    expect(result.ok).toBe(true)
    expect(receivedTargets).toEqual([{ resultId: 'result-1', label: '梯形的面积' }])
  })

  it('AC-S23 乙档：重写反馈保留结果编号和名称，不直接提供独立解题数值', async () => {
    const store = new MemoryArtifactStore()
    const fakeAsk = createFakeFreePageAsk({ valueMismatch: true })
    let repairInput: Record<string, unknown> | undefined
    const lane = createFreePageLane(async (tag, input) => {
      if (tag === 'rewrite') {
        repairInput = input
      }
      return fakeAsk(tag, input)
    }, store, createFakeRunner(), 'fake')

    const result = await lane.generate(FAKE_PROBLEM_TEXT)
    expect(result.ok).toBe(false)
    expect(repairInput?.['最终结果清单']).toEqual([{ resultId: 'result-1', label: '梯形的面积' }])
    expect(JSON.stringify(repairInput?.['程序检查没通过的地方'])).not.toContain('84')
  })

  it.each(['最终值是 184', '84 不对', '84≠正确答案', '84!=正确答案', '−84', '84分之1', '6分之84'])('AC-S23 乙档：字幕仅有误导性说法「%s」时不出卡', async (caption) => {
    const store = new MemoryArtifactStore()
    const fakeAsk = createFakeFreePageAsk()
    const fakeRunner = createFakeRunner()
    const lane = createFreePageLane(async (tag, input) => {
      const answer = await fakeAsk(tag, input)
      if (tag === 'solve' || !answer || typeof answer !== 'object' || !('facts' in answer)) {
        return answer
      }
      return { ...answer, facts: { givens: [], results: [{ label: '梯形的面积', value: '84', resultId: 'result-1', final: true }] } }
    }, store, async (html) => {
      const runtime = await fakeRunner(html)
      runtime.stages[2].caption = caption
      return runtime
    }, 'fake')

    const result = await lane.generate(FAKE_PROBLEM_TEXT)
    expect(result.ok).toBe(false)
    expect([...store.rows.values()][0].status).toBe('ABANDONED')
  })

  it.each([
    ['24/60', false],
    ['4/6 不对', false],
    ['6分之4', true],
    ['4/6', true],
  ])('AC-S23 乙档：分数字幕「%s」的完整数字与否定检查', async (caption, expectedPass) => {
    const store = new MemoryArtifactStore()
    const fakeAsk = createFakeFreePageAsk()
    const fakeRunner = createFakeRunner()
    const lane = createFreePageLane(async (tag, input) => {
      if (tag === 'solve') {
        return { answerable: true, results: [{ label: '分数和', value: '5/6', formula: '2/3+1/6', final: true }] }
      }
      const answer = await fakeAsk(tag, input)
      if (!answer || typeof answer !== 'object') {
        return answer
      }
      return { ...answer, facts: { givens: [], results: [
        { label: '通分结果', value: '4/6' },
        { label: '分数和', resultId: 'result-1', value: '5/6', final: true },
      ] } }
    }, store, async (html) => {
      const runtime = await fakeRunner(html)
      runtime.stages[0].caption = caption
      runtime.stages[1].caption = '分数条继续变化'
      runtime.stages[2].caption = '最后结果是 5/6'
      return runtime
    }, 'fake')

    const result = await lane.generate('计算 2/3 加 1/6')
    expect(result.ok).toBe(expectedPass)
    if (!expectedPass && !result.ok) {
      expect(result.reason).toContain('4/6')
    }
  })

  it('AC-S23 乙档：独立解题没有最终答案算式时不出卡', async () => {
    const store = new MemoryArtifactStore()
    const ask = createFakeFreePageAsk()
    const lane = createFreePageLane(async (tag, input) => {
      if (tag === 'solve') {
        return { answerable: true, results: [{ label: '面积', value: '84', final: true }] }
      }
      return ask(tag, input)
    }, store, createFakeRunner(), 'fake')

    const result = await lane.generate(FAKE_PROBLEM_TEXT)
    expect(result.ok).toBe(false)
    expect([...store.rows.values()][0].status).toBe('ABANDONED')
  })

  it('AC-S23 乙档：最终答案与算式复算不一致时不出卡', async () => {
    const store = new MemoryArtifactStore()
    const ask = createFakeFreePageAsk()
    const lane = createFreePageLane(async (tag, input) => {
      if (tag === 'solve') {
        return { answerable: true, results: [{ label: '面积', value: '84', formula: '4+10', final: true }] }
      }
      return ask(tag, input)
    }, store, createFakeRunner(), 'fake')

    const result = await lane.generate(FAKE_PROBLEM_TEXT)
    expect(result.ok).toBe(false)
    expect([...store.rows.values()][0].status).toBe('ABANDONED')
  })

  // 结果名称与替身页面上的结论一致：「不出卡」只可能是因为算式本身算不出来，不会顺带被名称对不上拦住。
  // S34 起算式里出现题面以外的数字不再拦卡（见下面「用到题面以外的数字」那条），这里不再列那几种。
  it.each([
    ['除零', '4/(10-10)', '84'],
    ['无法计算的文字', '4+10', '长方形'],
    ['不支持的 π 二次项', '4*pi*pi', '4*pi*pi'],
    ['含等号的表达式', '4+10=14', '14'],
    ['以含 π 的表达式作除数', '4/pi', '4/pi'],
    ['数字字面量过长', '999999999999999999999999999999', '84'],
  ])('AC-S23 乙档：%s 不出卡', async (_label, formula, value) => {
    const store = new MemoryArtifactStore()
    const ask = createFakeFreePageAsk()
    const lane = createFreePageLane(async (tag, input) => {
      if (tag === 'solve') {
        return { answerable: true, results: [{ label: '梯形的面积', value, formula, final: true }] }
      }
      return ask(tag, input)
    }, store, createFakeRunner(), 'fake')

    const result = await lane.generate(FAKE_PROBLEM_TEXT)
    expect(result.ok).toBe(false)
    expect([...store.rows.values()][0].status).toBe('ABANDONED')
  })

  it('S34 算式用到题面以外的数字，只要算出的结果等于答案就出卡', async () => {
    const store = new MemoryArtifactStore()
    const ask = createFakeFreePageAsk()
    const lane = createFreePageLane(async (tag, input) => {
      if (tag === 'solve') {
        // 70 不在题面里。鸡兔同笼的「鸡 2 只脚、兔 4 只脚」就是这类解法必需的常识数。
        return { answerable: true, results: [{ label: '梯形的面积', value: '84', formula: '4+10+70', final: true }] }
      }
      return ask(tag, input)
    }, store, createFakeRunner(), 'fake')

    const result = await lane.generate(FAKE_PROBLEM_TEXT)
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.llmCalls).toBe(2)
    }
  })

  it('AC-S23 乙档：π 按系数精确比较，平方指数可使用常量 2', async () => {
    const store = new MemoryArtifactStore()
    const fakeAsk = createFakeFreePageAsk()
    const fakeRunner = createFakeRunner()
    const lane = createFreePageLane(async (tag, input) => {
      if (tag === 'solve') {
        return { answerable: true, results: [{ label: '圆面积', value: '49*pi', formula: 'pi*7^2', final: true }] }
      }
      const answer = await fakeAsk(tag, input)
      if (!answer || typeof answer !== 'object') {
        return answer
      }
      return { ...answer, facts: { givens: [], results: [{ label: '圆面积', resultId: 'result-1', value: '49*pi', final: true }] } }
    }, store, async (html) => {
      const runtime = await fakeRunner(html)
      runtime.stages[2].caption += ' 圆面积是 49*pi。'
      return runtime
    }, 'fake')

    const result = await lane.generate('一个圆半径是 7，面积是多少？')
    if (!result.ok) {
      throw new Error(result.reason)
    }
    expect(result.ok).toBe(true)
  })

  it('AC-S23 乙档：题面分数与等值小数按数值匹配', async () => {
    const store = new MemoryArtifactStore()
    const fakeAsk = createFakeFreePageAsk()
    const fakeRunner = createFakeRunner()
    const lane = createFreePageLane(async (tag, input) => {
      if (tag === 'solve') {
        return { answerable: true, results: [{ label: '结果', value: '1/2', formula: '0.5', final: true }] }
      }
      const answer = await fakeAsk(tag, input)
      if (!answer || typeof answer !== 'object') {
        return answer
      }
      return { ...answer, facts: { givens: [], results: [{ label: '结果', resultId: 'result-1', value: '1/2', final: true }] } }
    }, store, async (html) => {
      const runtime = await fakeRunner(html)
      runtime.stages[2].caption += ' 结果是 1/2。'
      return runtime
    }, 'fake')

    const result = await lane.generate('把 1/2 写成小数')
    if (!result.ok) {
      throw new Error(result.reason)
    }
    expect(result.ok).toBe(true)
  })

  it('AC-S23 乙档：多个最终数值均复算并与页面对应', async () => {
    const store = new MemoryArtifactStore()
    const fakeAsk = createFakeFreePageAsk()
    const lane = createFreePageLane(async (tag, input) => {
      if (tag === 'solve') {
        return { answerable: true, results: [
          { label: '拼成的底', value: '14', formula: '4+10', final: true },
          { label: '梯形面积', value: '84', formula: '(4+10)*12/2', final: true },
        ] }
      }
      const answer = await fakeAsk(tag, input)
      if (!answer || typeof answer !== 'object') {
        return answer
      }
      return { ...answer, facts: { givens: [], results: [
        { label: '拼成的底', resultId: 'result-1', value: '14', final: true },
        { label: '梯形面积', resultId: 'result-2', value: '84', final: true },
      ] } }
    }, store, createFakeRunner(), 'fake')

    const result = await lane.generate(FAKE_PROBLEM_TEXT)
    expect(result.ok).toBe(true)
  })

  it('AC-S23 乙档：页面多报或漏报最终答案都不出卡', async () => {
    const store = new MemoryArtifactStore()
    const fakeAsk = createFakeFreePageAsk()
    const lane = createFreePageLane(async (tag, input) => {
      const answer = await fakeAsk(tag, input)
      if (tag === 'solve' || !answer || typeof answer !== 'object') {
        return answer
      }
      return { ...answer, facts: { givens: [], results: [
        { label: '梯形的面积', resultId: 'result-1', value: '84', final: true },
        { label: '多余结果', resultId: 'result-2', value: '14', final: true },
      ] } }
    }, store, createFakeRunner(), 'fake')

    const result = await lane.generate(FAKE_PROBLEM_TEXT)
    expect(result.ok).toBe(false)
    expect([...store.rows.values()][0].status).toBe('ABANDONED')
  })

  it('AC-S23 乙档：页面数值与附带表达式冲突时不出卡', async () => {
    const store = new MemoryArtifactStore()
    const fakeAsk = createFakeFreePageAsk()
    const lane = createFreePageLane(async (tag, input) => {
      const answer = await fakeAsk(tag, input)
      if (tag === 'solve' || !answer || typeof answer !== 'object') {
        return answer
      }
      return { ...answer, facts: { givens: [], results: [{ label: '梯形的面积', resultId: 'result-1', value: '84', expr: '14', final: true }] } }
    }, store, createFakeRunner(), 'fake')

    const result = await lane.generate(FAKE_PROBLEM_TEXT)
    expect(result.ok).toBe(false)
    expect([...store.rows.values()][0].status).toBe('ABANDONED')
  })

  it('AC-S23 好路径出卡：READY 产物带页面、标题、幕数与检查报告，两次模型调用', async () => {
    const store = new MemoryArtifactStore()
    const lane = makeLane(store)
    const result = await lane.generate(FAKE_PROBLEM_TEXT)
    expect(result.ok).toBe(true)
    if (!result.ok) {
      return
    }
    expect(result.reused).toBe(false)
    expect(result.title).toBe('梯形面积公式的由来')
    expect(result.stageCount).toBe(3)
    expect(result.llmCalls).toBe(2)
    const row = store.rowByFingerprint(result.artifactId ? store.rows.get(result.artifactId)!.fingerprint : '')
    expect(row?.status).toBe('READY')
    // 快照是外壳（沙箱内嵌框），模型原始页面在 page.source 里保留
    expect(row?.source).toContain('sandbox="allow-scripts"')
    expect(row?.source).not.toContain('<svg')
    expect(row?.page?.source).toContain('<svg')
    expect(row?.page?.title).toBe('梯形面积公式的由来')
    expect(row?.page?.stageCount).toBe(3)
    expect(row?.page?.modelVersion).toBe(`fake@${FREE_PAGE_PROMPT_VERSION}`)
    const report = row?.page?.checkReport as FreePageCheckReport
    expect(report.checks.map((item) => item.name)).toEqual(['shape', 'static', 'runtime', 'math', 'cross'])
    expect(report.checks.every((item) => item.pass)).toBe(true)
    expect(report.llmCalls).toBe(2)
  })

  it('AC-S23 同题再生成命中复用，不再花模型调用', async () => {
    const store = new MemoryArtifactStore()
    const lane = makeLane(store)
    await lane.generate(FAKE_PROBLEM_TEXT)
    const second = await lane.generate(FAKE_PROBLEM_TEXT)
    expect(second.ok).toBe(true)
    if (second.ok) {
      expect(second.reused).toBe(true)
      expect(second.llmCalls).toBe(0)
    }
  })

  it('S34 出卡路径的进度是四步依次收尾，且不含答案数值', async () => {
    const store = new MemoryArtifactStore()
    const snapshots: TutorAnimationProgress[] = []
    await makeLane(store).generate(FAKE_PROBLEM_TEXT, async (progress) => {
      snapshots.push(progress)
    })
    const last = snapshots.at(-1)
    expect(last?.steps.map((step) => `${step.key}:${step.status}`)).toEqual([
      'SOLVE:DONE',
      'WRITE:DONE',
      'RENDER:DONE',
      'CHECK:DONE',
    ])
    // 只带步骤码、状态和个数：结构上放不下答案数值。
    for (const snapshot of snapshots) {
      for (const step of snapshot.steps) {
        expect(Object.keys(step).sort()).toEqual(step.count === undefined ? ['key', 'status'] : ['count', 'key', 'status'])
      }
    }
  })

  it('S34 解题认为算不了：不出卡、原因归类 UNSOLVABLE、模型那句话单独带给孩子端、留档放弃', async () => {
    const store = new MemoryArtifactStore()
    const result = await makeLane(store, { unanswerable: true }).generate(FAKE_PROBLEM_TEXT)
    expect(result).toMatchObject({ ok: false, failReason: 'UNSOLVABLE', llmCalls: 1, failDetail: '这道题缺条件，算不出结果' })
    const row = [...store.rows.values()][0]
    expect(row.status).toBe('ABANDONED')
    expect(row.abandonReasons.join()).toContain('算不了')
  })

  it('AC-S23 模型说不适合动画：不出卡、原因归类 NOT_SUPPORTED', async () => {
    const store = new MemoryArtifactStore()
    const result = await makeLane(store, { notVisualizable: true }).generate(FAKE_PROBLEM_TEXT)
    expect(result).toMatchObject({ ok: false, failReason: 'NOT_SUPPORTED', llmCalls: 2 })
    expect(result.ok === false && result.reason).toContain('不合适')
  })

  it('AC-S23 首版被截断：退回重写一次后出卡，共三次调用', async () => {
    const store = new MemoryArtifactStore()
    const result = await makeLane(store, { truncatedFirst: true }).generate(FAKE_PROBLEM_TEXT)
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.llmCalls).toBe(3)
    }
  })

  it('AC-S23 首版带外链：静态检查拦下，重写后出卡', async () => {
    const store = new MemoryArtifactStore()
    const probe = progressProbe()
    const result = await makeLane(store, { externalLinkFirst: true }).generate(FAKE_PROBLEM_TEXT, probe.report)
    expect(result.ok).toBe(true)
    // 幕数取最终那一版：首版没进浏览器（幕数 0），重写版跑通 3 幕，孩子看到的该是 3。
    expect(statusesOf(probe.snapshots.at(-1))).toEqual(['SOLVE:DONE', 'WRITE:DONE', 'RENDER:DONE', 'CHECK:DONE'])
    expect(probe.snapshots.at(-1)?.steps.find((step) => step.key === 'RENDER')?.count).toBe(3)
  })

  it('AC-S23 页面结论与独立解题对不上：重写也对不上就放弃，原因 ATTEMPTS_EXHAUSTED', async () => {
    const store = new MemoryArtifactStore()
    const probe = progressProbe()
    const result = await makeLane(store, { valueMismatch: true }).generate(FAKE_PROBLEM_TEXT, probe.report)
    expect(result).toMatchObject({ ok: false, failReason: 'ATTEMPTS_EXHAUSTED' })
    const row = [...store.rows.values()][0]
    expect(row.status).toBe('ABANDONED')
    expect(row.abandonReasons.join()).toContain('20')
    // 失败落在核对这一步：页面跑得起来，只是结论对不上，前三步照常完成。
    expect(statusesOf(probe.snapshots.at(-1))).toEqual(['SOLVE:DONE', 'WRITE:DONE', 'RENDER:DONE', 'CHECK:FAILED'])
    // 重写等于从头再写：首版停在「核对进行中」，重写之前步骤表回到「写页面进行中」。
    const tables = tablesOf(probe)
    const stuckAtCheck = indexOfTable(tables, ['SOLVE:DONE', 'WRITE:DONE', 'RENDER:DONE', 'CHECK:RUNNING'])
    expect(stuckAtCheck).toBeGreaterThan(-1)
    expect(indexOfTable(tables, ['SOLVE:DONE', 'WRITE:RUNNING'], true)).toBeGreaterThan(stuckAtCheck)
  })

  it.each([
    ['页面运行报错', 'pageErrors'],
    ['运行时画面空白', 'blankStages'],
    ['运行时拿不到幕数', 'noStageCount'],
  ] as const)('S34 %s：没通过的是跑页面，步骤表停在这一步，不出现核对', async (_label, knob) => {
    const store = new MemoryArtifactStore()
    const probe = progressProbe()
    const result = await makeLane(store, { [knob]: true }).generate(FAKE_PROBLEM_TEXT, probe.report)
    expect(result).toMatchObject({ ok: false, failReason: 'ATTEMPTS_EXHAUSTED' })
    const tables = tablesOf(probe)
    expect(tables.at(-1)).toEqual(['SOLVE:DONE', 'WRITE:DONE', 'RENDER:FAILED'])
    // 首版跑不起来时步骤表停在「跑页面进行中」；重写等于从头再写，回到「写页面进行中」。
    const stuckAtRender = indexOfTable(tables, ['SOLVE:DONE', 'WRITE:DONE', 'RENDER:RUNNING'])
    expect(stuckAtRender).toBeGreaterThan(-1)
    expect(indexOfTable(tables, ['SOLVE:DONE', 'WRITE:RUNNING'], true)).toBeGreaterThan(stuckAtRender)
  })

  it('AC-S23 运行时画面空白：不出卡、ATTEMPTS_EXHAUSTED', async () => {
    const store = new MemoryArtifactStore()
    const result = await makeLane(store, { blankStages: true }).generate(FAKE_PROBLEM_TEXT)
    expect(result).toMatchObject({ ok: false, failReason: 'ATTEMPTS_EXHAUSTED' })
  })

  it('AC-S23 运行时拿不到幕数：不出卡、ATTEMPTS_EXHAUSTED', async () => {
    const store = new MemoryArtifactStore()
    const result = await makeLane(store, { noStageCount: true }).generate(FAKE_PROBLEM_TEXT)
    expect(result).toMatchObject({ ok: false, failReason: 'ATTEMPTS_EXHAUSTED' })
  })

  it('AC-S23 页面运行报错：不出卡、ATTEMPTS_EXHAUSTED', async () => {
    const store = new MemoryArtifactStore()
    const result = await makeLane(store, { pageErrors: true }).generate(FAKE_PROBLEM_TEXT)
    expect(result).toMatchObject({ ok: false, failReason: 'ATTEMPTS_EXHAUSTED' })
  })

  it('AC-S23 模型调用抛错（供应商故障）：原因 UNAVAILABLE，产物留在 GENERATING 等 TTL 重来', async () => {
    const store = new MemoryArtifactStore()
    const lane = createFreePageLane(
      async () => {
        throw new Error('provider timeout')
      },
      store,
      createFakeRunner(),
      'fake',
    )
    const result = await lane.generate(FAKE_PROBLEM_TEXT)
    expect(result).toMatchObject({ ok: false, failReason: 'UNAVAILABLE', llmCalls: 1 })
    expect([...store.rows.values()][0].status).toBe('GENERATING')
  })

  it('AC-S23 同一道进行中的题不重复生成：IN_FLIGHT 直接回 UNAVAILABLE', async () => {
    const store = new MemoryArtifactStore()
    const slowLane = createFreePageLane(
      async (tag) => {
        await new Promise((resolve) => setTimeout(resolve, 20))
        return tag === 'solve'
          ? { answerable: true, givens: [], results: [{ label: '面积', value: '84', final: true }], steps: [] }
          : { visualizable: true, title: '梯形面积公式的由来', html: fakePageSource(), facts: { givens: [], results: [{ label: '面积', value: '84', final: true }] } }
      },
      store,
      createFakeRunner(),
      'fake',
    )
    const first = slowLane.generate(FAKE_PROBLEM_TEXT)
    const second = await slowLane.generate(FAKE_PROBLEM_TEXT)
    await first
    expect(second).toMatchObject({ ok: false, failReason: 'UNAVAILABLE' })
  })

  it('S34 调用预算是 4 次（解题、重解、写页面、重写各一次）', () => {
    expect(FREE_PAGE_CALL_BUDGET).toBe(4)
  })

  it.each([
    [FAKE_UNSOLVABLE_MARK, 'UNSOLVABLE', ['SOLVE:FAILED']],
    [FAKE_SOLVE_MISMATCH_MARK, 'SOLVE_MISMATCH', ['SOLVE:FAILED']],
    [FAKE_PAGE_MISMATCH_MARK, 'ATTEMPTS_EXHAUSTED', ['SOLVE:DONE', 'WRITE:DONE', 'RENDER:DONE', 'CHECK:FAILED']],
  ])('S34 替身认题面记号「%s」：归类 %s，步骤表收在 %j', async (mark, failReason, statuses) => {
    const store = new MemoryArtifactStore()
    const probe = progressProbe()
    const result = await makeLane(store).generate(`${FAKE_PROBLEM_TEXT}${mark}`, probe.report)
    expect(result).toMatchObject({ ok: false, failReason })
    expect(statusesOf(probe.snapshots.at(-1))).toEqual(statuses)
  })

  it('S34 题面不带记号时替身照常出卡（记号不误伤普通题面）', async () => {
    const store = new MemoryArtifactStore()
    const result = await makeLane(store).generate(FAKE_PROBLEM_TEXT)
    expect(result.ok).toBe(true)
  })

  it('S34 核对不过就带问题重解一次：第二次通过后照常出卡', async () => {
    const store = new MemoryArtifactStore()
    const result = await makeLane(store, { solveMismatch: 'first' }).generate(FAKE_PROBLEM_TEXT)
    expect(result.ok).toBe(true)
    if (result.ok) {
      // 解题 + 重解 + 写页面，没有触发重写
      expect(result.llmCalls).toBe(3)
    }
  })

  it('S34 两次核对都不过：不出卡、归类 SOLVE_MISMATCH、只花两次调用', async () => {
    const store = new MemoryArtifactStore()
    const result = await makeLane(store, { solveMismatch: 'always' }).generate(FAKE_PROBLEM_TEXT)
    expect(result).toMatchObject({ ok: false, failReason: 'SOLVE_MISMATCH', llmCalls: 2 })
    // 没算对是我这边的事：只给固定文案，不带孩子端原因详情。
    expect(result.ok === false && result.failDetail).toBeUndefined()
    // 没算对就别写页面：不让孩子等一份注定对不上的动画
    const row = [...store.rows.values()][0]
    expect(row.status).toBe('ABANDONED')
  })

  it('S34 步骤表在解题失败时只留下失败的那一步', async () => {
    const store = new MemoryArtifactStore()
    const snapshots: TutorAnimationProgress[] = []
    await makeLane(store, { solveMismatch: 'always' }).generate(FAKE_PROBLEM_TEXT, async (progress) => {
      snapshots.push(progress)
    })
    const last = snapshots.at(-1)
    expect(last?.steps.map((step) => `${step.key}:${step.status}`)).toEqual(['SOLVE:FAILED'])
  })

  it('S34 写页面拿不到内容时走重写：第二次写好就正常出卡，不再整次判死', async () => {
    const store = new MemoryArtifactStore()
    const probe = progressProbe()
    const fakeAsk = createFakeFreePageAsk()
    let writes = 0
    const lane = createFreePageLane(async (tag, input) => {
      if (tag === 'write' || tag === 'rewrite') {
        writes += 1
        if (writes === 1) {
          // 产线上遇到过的两种：模型返回空内容、返回的 JSON 被截断。都按一条问题退回重写。
          return { writeFailed: true, writeFailure: '模型没有返回内容' }
        }
      }
      return fakeAsk(tag, input)
    }, store, createFakeRunner(), 'fake')

    const result = await lane.generate(FAKE_PROBLEM_TEXT, probe.report)
    expect(result).toMatchObject({ ok: true, llmCalls: 3 })
    expect([...store.rows.values()][0].status).toBe('READY')
    expect(statusesOf(probe.snapshots.at(-1))).toEqual(['SOLVE:DONE', 'WRITE:DONE', 'RENDER:DONE', 'CHECK:DONE'])
    // 没拿到页面的那一次不算「写好了」：重写拿到页面之前，步骤表一直停在「写页面进行中」，没有跑页面这一行。
    const firstWritten = probe.snapshots.findIndex((snapshot) => statusesOf(snapshot).includes('WRITE:DONE'))
    expect(statusesOf(probe.snapshots[firstWritten - 1])).toEqual(['SOLVE:DONE', 'WRITE:RUNNING'])
  })

  it('S34 两次都拿不到页面：不出卡、归类 ATTEMPTS_EXHAUSTED，步骤表停在写页面没通过', async () => {
    const store = new MemoryArtifactStore()
    const probe = progressProbe()
    const fakeAsk = createFakeFreePageAsk()
    const lane = createFreePageLane(async (tag, input) => {
      if (tag === 'write' || tag === 'rewrite') {
        return { writeFailed: true, writeFailure: '模型返回的内容不是完整 JSON' }
      }
      return fakeAsk(tag, input)
    }, store, createFakeRunner(), 'fake')

    const result = await lane.generate(FAKE_PROBLEM_TEXT, probe.report)
    expect(result).toMatchObject({ ok: false, failReason: 'ATTEMPTS_EXHAUSTED', llmCalls: 3 })
    expect(result.ok === false && result.reason).toContain('没能拿到页面')
    // 失败在写页面：这一步标没通过，步骤表里不出现「跑页面」「核对」。
    expect(statusesOf(probe.snapshots.at(-1))).toEqual(['SOLVE:DONE', 'WRITE:FAILED'])
  })

  it('S34 首次没拿到页面、重写的页面又没过检查：四步都在，没通过的是核对', async () => {
    const store = new MemoryArtifactStore()
    const probe = progressProbe()
    const fakeAsk = createFakeFreePageAsk({ valueMismatch: true })
    let writes = 0
    const lane = createFreePageLane(async (tag, input) => {
      if (tag === 'write' || tag === 'rewrite') {
        writes += 1
        if (writes === 1) {
          return { writeFailed: true, writeFailure: '模型没有返回内容' }
        }
      }
      return fakeAsk(tag, input)
    }, store, createFakeRunner(), 'fake')

    const result = await lane.generate(FAKE_PROBLEM_TEXT, probe.report)
    expect(result).toMatchObject({ ok: false, failReason: 'ATTEMPTS_EXHAUSTED', llmCalls: 3 })
    expect(statusesOf(probe.snapshots.at(-1))).toEqual(['SOLVE:DONE', 'WRITE:DONE', 'RENDER:DONE', 'CHECK:FAILED'])
  })

  it('S34 模型调用抛错时，正在做的那一步要改判没通过（不能永远停在进行中）', async () => {
    const store = new MemoryArtifactStore()
    const snapshots: TutorAnimationProgress[] = []
    const fakeAsk = createFakeFreePageAsk()
    const lane = createFreePageLane(async (tag, input) => {
      if (tag === 'write') {
        throw new Error('CHAT_UNAVAILABLE: EMPTY_CONTENT')
      }
      return fakeAsk(tag, input)
    }, store, createFakeRunner(), 'fake')

    const result = await lane.generate(FAKE_PROBLEM_TEXT, async (progress) => {
      snapshots.push(progress)
    })
    expect(result).toMatchObject({ ok: false, failReason: 'UNAVAILABLE' })
    const last = snapshots.at(-1)
    expect(last?.steps.map((step) => `${step.key}:${step.status}`)).toEqual(['SOLVE:DONE', 'WRITE:FAILED'])
  })

  it('AC-S23 起不了浏览器（拍板 #4）：不重写直接判不过 ATTEMPTS_EXHAUSTED，只花解题+写页面两次调用', async () => {
    const store = new MemoryArtifactStore()
    const brokenRunner: FreePageRunner = async () => {
      throw new FreePageBrowserUnavailableError('找不到可用的浏览器')
    }
    const result = await makeLane(store, {}, brokenRunner).generate(FAKE_PROBLEM_TEXT)
    expect(result).toMatchObject({ ok: false, failReason: 'ATTEMPTS_EXHAUSTED', llmCalls: 2 })
    expect(result.ok === false && result.reason).toContain('浏览器')
  })

  it('AC-S23 指纹按「free-page 道、模型名、提示版本」命名空间，与旧场景产物互不干扰', () => {
    const fp = freePageFingerprint('qwen-max', FAKE_PROBLEM_TEXT)
    const otherModel = freePageFingerprint('deepseek-chat', FAKE_PROBLEM_TEXT)
    const otherProblem = freePageFingerprint('qwen-max', '另一道题')
    // 命名空间进哈希输入：换模型、换提示版本、换题面都得到不同指纹，旧场景产物（scene 命名空间）同一道题的指纹也不会撞上。
    expect(fp).not.toBe(otherModel)
    expect(fp).not.toBe(otherProblem)
    expect(fp).not.toBe(sceneFingerprint('auto', FAKE_PROBLEM_TEXT))
    // 旧提示版本的 READY 产物没有乙档证明，不能被新请求复用。
    expect(fp).not.toBe(sceneFingerprint('free-page/qwen-max/gen2-v4-responsive-motion', FAKE_PROBLEM_TEXT))
    // v5 已做数值复算，但未绑定名称与编号，也不能在本版复用。
    expect(fp).not.toBe(sceneFingerprint('free-page/qwen-max/gen2-v5-math-recheck', FAKE_PROBLEM_TEXT))
    expect(fp).toMatch(/^[0-9a-f]{64}$/)
    expect(FREE_PAGE_MODEL).toBe('free-page')
  })
})
