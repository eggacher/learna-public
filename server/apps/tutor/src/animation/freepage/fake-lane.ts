/**
 * 自由页道的受控替身（缺省）：不联网、确定性，让「自由页道 → 产物仓 → 出卡」这条链在门禁栈里可测。
 *
 * 与正式实现同一个思路：不装成真实模型的水平，但解题、写页面、检查、落库走的是和正式实现
 * 同一段编排代码。替身只认梯形面积这一类形状固定的题（读题靠正则），带旋钮模拟各类失败路径，
 * 供单测与门禁覆盖「不出卡」的各个原因；门禁集成用例还可以在题面里带记号来点戏（见 fake-marks）。
 */
import { createFreePageLane, type FreePageArtifactStore, type FreePageLanePort } from './freepage-lane'
import type { FreePageAsk } from './prompts'
import type { ArtifactStorePort } from '../artifact-store'
import type { FreePageRunner, FreePageRuntime } from './runtime-checks'
import { isStampProblem, stampPageSource, STAMP_CAPTIONS, STAMP_FACTS, STAMP_SOLVE } from './fake-stamp'
import { FAKE_CAPTIONS, fakePageSource } from './fake-page-source'
import { FAKE_MARKS, FAKE_PAGE_MISMATCH_MARK, FAKE_SOLVE_MISMATCH_MARK, FAKE_UNSOLVABLE_MARK } from './fake-marks'

/** 替身默认演的题：梯形上底 4、下底 10、高 12，拼成平行四边形底 14、面积 84。 */
export const FAKE_PROBLEM_TEXT = '一个梯形，上底 4 厘米，下底 10 厘米，高 12 厘米，2 个这样的梯形可拼成平行四边形。它的面积是多少平方厘米？'

const FAKE_SOLVE = {
  answerable: true,
  givens: [
    { label: '上底', value: '4', unit: '厘米' },
    { label: '下底', value: '10', unit: '厘米' },
    { label: '高', value: '12', unit: '厘米' },
  ],
  results: [
    { label: '拼成的平行四边形的底', value: '14', unit: '厘米' },
    { label: '梯形的面积', value: '84', unit: '平方厘米', formula: '(4+10)*12/2', final: true },
  ],
  steps: ['两个一样的梯形可以拼成一个平行四边形', '平行四边形的底是上底加下底 14 厘米', '面积是底乘高除以 2，等于 84 平方厘米'],
}

export const FAKE_FACTS = {
  givens: [
    { label: '上底', value: '4', unit: '厘米' },
    { label: '下底', value: '10', unit: '厘米' },
    { label: '高', value: '12', unit: '厘米' },
  ],
  results: [
    { label: '拼成的平行四边形的底', value: '14', unit: '厘米' },
    { label: '梯形的面积', resultId: 'result-1', value: '84', unit: '平方厘米', final: true },
  ],
}

/** 替身会演出的失败路径（缺省全不开启，即好路径）。 */
export interface FakeFreePageOptions {
  /** 解题就说这道题算不了。 */
  unanswerable?: boolean
  /**
   * 独立解题的核对旋钮（S34）：first = 第一次的算式算不出给的数值（重解一次就能过）；
   * always = 两次都对不上，用来演「我没算对」。
   */
  solveMismatch?: 'first' | 'always'
  /** 写页面直接说不适合做动画。 */
  notVisualizable?: boolean
  /** 首版页面带截断标记（重写给好页面）。 */
  truncatedFirst?: boolean
  /** 首版页面带外链（静态检查拦下，重写给好页面）。 */
  externalLinkFirst?: boolean
  /** 页面结论与独立解题对不上（重写也对不上）。 */
  valueMismatch?: boolean
  /** 运行时画面空白（shapes 为 0）。 */
  blankStages?: boolean
  /** 运行时拿不到幕数（learnaStages 缺失）。 */
  noStageCount?: boolean
  /** 页面运行时报错。 */
  pageErrors?: boolean
}

/** 把最终答案的算式改成一个算不出该数值的式子：用来演「核对不过」。 */
function withBrokenFormula(solved: unknown): unknown {
  const record = { ...(solved as Record<string, unknown>) }
  const results = Array.isArray(record.results) ? record.results : []
  record.results = results.map((entry) => {
    if (!entry || typeof entry !== 'object' || (entry as Record<string, unknown>).final !== true) {
      return entry
    }
    const item = { ...(entry as Record<string, unknown>) }
    item.formula = `${String(item.formula ?? item.value)}+1`
    return item
  })
  return record
}

/** 题面里带的记号：解题、写页面、重写三种输入都把题面放在「孩子的话」里。 */
function markOf(input: Record<string, unknown>): string | undefined {
  const text = input['孩子的话']
  return typeof text === 'string' ? FAKE_MARKS.find((mark) => text.includes(mark)) : undefined
}

/** 按旋钮出题的替身 ask：solve 永远是同一份独立解题，write/rewrite 按旋钮和次数演。 */
export function createFakeFreePageAsk(options: FakeFreePageOptions = {}): FreePageAsk {
  let writes = 0
  let solves = 0
  return async (tag, input) => {
    const isStamp = isStampProblem(input)
    const mark = markOf(input)
    if (tag === 'solve') {
      if (options.unanswerable || mark === FAKE_UNSOLVABLE_MARK) {
        return { answerable: false, reason: '这道题缺条件，算不出结果' }
      }
      solves += 1
      const base = isStamp ? STAMP_SOLVE : FAKE_SOLVE
      // 旋钮与记号命中哪个都演核对不过：first 只坏第一次，always 两次都坏。
      const mismatch = options.solveMismatch ?? (mark === FAKE_SOLVE_MISMATCH_MARK ? 'always' : undefined)
      if (!mismatch) {
        return base
      }
      const broken = mismatch === 'always' || solves === 1
      return broken ? withBrokenFormula(base) : base
    }
    writes += 1
    if (options.notVisualizable) {
      return { visualizable: false, reason: '这道题是概念解释，不合适用动画来讲' }
    }
    const mismatch = options.valueMismatch || mark === FAKE_PAGE_MISMATCH_MARK
    if (isStamp && !mismatch && !options.externalLinkFirst && !options.truncatedFirst) {
      return { visualizable: true, title: '邮票数量变化', html: stampPageSource(), facts: STAMP_FACTS }
    }
    return {
      visualizable: true,
      title: '梯形面积公式的由来',
      html: options.externalLinkFirst && writes === 1
        ? fakePageSource().replace('</title>', '</title><link rel="stylesheet" href="https://cdn.example.com/x.css">')
        : fakePageSource(),
      facts: mismatch
        ? { ...FAKE_FACTS, results: [{ label: '拼成的平行四边形的底', value: '20', unit: '厘米' }] }
        : FAKE_FACTS,
      ...(options.truncatedFirst && writes === 1 ? { truncated: true } : {}),
    }
  }
}

/**
 * 替身的逐幕实跑：不进浏览器，按页面里的 learna-facts 和固定剧本回运行时数据。
 * html 解析不出 facts 就如实回空——让 combineChecks 自己拦。
 */
export function createFakeRunner(options: FakeFreePageOptions = {}): FreePageRunner {
  return async (html) => {
    const factsRaw = /<script type="application\/json" id="learna-facts">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? ''
    const stageCount = options.noStageCount ? null : 3
    const isStamp = factsRaw.includes('原有邮票')
    const captions = isStamp ? [...STAMP_CAPTIONS] : [...FAKE_CAPTIONS]
    const svgHtml = options.blankStages
      ? ['', '', '']
      : ['<polygon points="150,260 250,140 350,140 450,260"/>', '<polygon points="150,260 250,140 350,140 450,260"/><polygon points="450,260 350,140 550,140 650,260"/>', '<polygon points="150,260 250,140 350,140 450,260"/><polygon points="450,260 350,140 550,140 650,260"/><text>84</text>']
    const runtime: FreePageRuntime = {
      pageErrors: options.pageErrors ? ['SyntaxError: Unexpected token'] : [],
      requests: [],
      pageFactsRaw: factsRaw,
      stageCount,
      stages: captions.map((caption, index) => ({
        index,
        caption,
        svg: true,
        svgHtml: svgHtml[index],
        // 空白旋钮演的是「真的什么都没画」；只有文字的写法由 combineChecks 单测单独覆盖。
        texts: options.blankStages ? [] : [caption],
        shapes: options.blankStages ? 0 : index === 0 ? 1 : 2,
        paintedRatio: options.blankStages ? 0 : 0.25,
      })),
    }
    return runtime
  }
}

/** 替身道 = 同一段编排 + 脚本化的 ask 与 runner。 */
export function createFakeFreePageLane(artifacts: FreePageArtifactStore, options: FakeFreePageOptions = {}): FreePageLanePort {
  return createFreePageLane(createFakeFreePageAsk(options), artifacts, createFakeRunner(options), 'fake')
}
