/**
 * 自由页道编排的单元测试（S23 步 3）：受控替身 ask/runner + 内存产物仓桩，走 createFreePageLane
 * 同一段编排代码，覆盖出卡、复用、四类失败原因与调用预算。
 */
import { describe, expect, it } from 'vitest'
import { sceneFingerprint } from '../template-registry'
import {
  createFreePageLane,
  freePageFingerprint,
  FREE_PAGE_CALL_BUDGET,
  FREE_PAGE_MODEL,
  FreePageBrowserUnavailableError,
  type FreePageArtifactClaim,
  type FreePageArtifactStore,
  type FreePageRunner,
} from './freepage-lane'
import { createFakeFreePageAsk, createFakeRunner, FAKE_PROBLEM_TEXT, fakePageSource, type FakeFreePageOptions } from './fake-lane'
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

  it.each([
    ['题面外数字', '4+10+70', '84'],
    ['数字子串', '1+83', '84'],
    ['除零', '4/(10-10)', '84'],
    ['无法计算的文字', '4+10', '长方形'],
    ['不支持的 π 二次项', '4*pi*pi', '4*pi*pi'],
    ['含等号的表达式', '4+10=14', '14'],
    ['完全未使用题面数字', 'pi-pi', '0'],
    ['以含 π 的表达式作除数', '4/pi', '4/pi'],
    ['数字字面量过长', '999999999999999999999999999999', '84'],
  ])('AC-S23 乙档：%s 不出卡', async (_label, formula, value) => {
    const store = new MemoryArtifactStore()
    const ask = createFakeFreePageAsk()
    const lane = createFreePageLane(async (tag, input) => {
      if (tag === 'solve') {
        return { answerable: true, results: [{ label: '面积', value, formula, final: true }] }
      }
      return ask(tag, input)
    }, store, createFakeRunner(), 'fake')

    const result = await lane.generate(FAKE_PROBLEM_TEXT)
    expect(result.ok).toBe(false)
    expect([...store.rows.values()][0].status).toBe('ABANDONED')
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
    expect(row?.page?.modelVersion).toBe('fake@gen2-v6-result-binding')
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

  it('AC-S23 进度只报 READING 和 PLANNING 两个阶段', async () => {
    const store = new MemoryArtifactStore()
    const phases: string[] = []
    await makeLane(store).generate(FAKE_PROBLEM_TEXT, FAKE_PROBLEM_TEXT, async ({ phase }) => {
      phases.push(phase)
    })
    expect(phases).toEqual(['READING', 'PLANNING'])
  })

  it('AC-S23 解题认为算不了：不出卡、原因归类 NOT_SUPPORTED、留档放弃', async () => {
    const store = new MemoryArtifactStore()
    const result = await makeLane(store, { unanswerable: true }).generate(FAKE_PROBLEM_TEXT)
    expect(result).toMatchObject({ ok: false, failReason: 'NOT_SUPPORTED', llmCalls: 1 })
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
    const result = await makeLane(store, { externalLinkFirst: true }).generate(FAKE_PROBLEM_TEXT)
    expect(result.ok).toBe(true)
  })

  it('AC-S23 页面结论与独立解题对不上：重写也对不上就放弃，原因 ATTEMPTS_EXHAUSTED', async () => {
    const store = new MemoryArtifactStore()
    const result = await makeLane(store, { valueMismatch: true }).generate(FAKE_PROBLEM_TEXT)
    expect(result).toMatchObject({ ok: false, failReason: 'ATTEMPTS_EXHAUSTED' })
    const row = [...store.rows.values()][0]
    expect(row.status).toBe('ABANDONED')
    expect(row.abandonReasons.join()).toContain('20')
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

  it('AC-S23 调用预算是 3 次（解题、写页面、重写各一次）', () => {
    expect(FREE_PAGE_CALL_BUDGET).toBe(3)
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

  it('AC-S23 指纹按「free-page 道、模型名、提示版本」命名空间，与通用道互不干扰', () => {
    const fp = freePageFingerprint('qwen-max', FAKE_PROBLEM_TEXT)
    const otherModel = freePageFingerprint('deepseek-chat', FAKE_PROBLEM_TEXT)
    const otherProblem = freePageFingerprint('qwen-max', '另一道题')
    // 命名空间进哈希输入：换模型、换提示版本、换题面都得到不同指纹，通用道同一道题的指纹也不会撞上。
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
