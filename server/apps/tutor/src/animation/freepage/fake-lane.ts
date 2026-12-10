/**
 * 自由页道的受控替身（缺省）：不联网、确定性，让「自由页道 → 产物仓 → 出卡」这条链在门禁栈里可测。
 *
 * 与通用道替身同一个思路：不装成真实模型的水平，但解题、写页面、检查、落库走的是和正式实现
 * 同一段编排代码。替身只认梯形面积这一类形状固定的题（读题靠正则），带旋钮模拟各类失败路径，
 * 供单测与门禁覆盖「不出卡」的各个原因。
 */
import { createFreePageLane, type FreePageArtifactStore, type FreePageLanePort, type FreePageRunner } from './freepage-lane'
import type { FreePageAsk } from './prompts'
import type { ArtifactStorePort } from '../artifact-store'
import type { FreePageRuntime } from './runtime-checks'
import { isStampProblem, stampPageSource, STAMP_CAPTIONS, STAMP_FACTS, STAMP_SOLVE } from './fake-stamp'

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

export const FAKE_CAPTIONS = [
  '两个一模一样的梯形，把其中一个翻个面，拼在一起。',
  '拼成了平行四边形，底是上底加下底，14 厘米；高还是 12 厘米。',
  '平行四边形的面积是底乘高，两个梯形拼成的，所以一个梯形就是 14 乘 12 除以 2，等于 84 平方厘米。',
]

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

/** 替身的页面：内联 SVG 分三幕，learnaStages/learnaGo 齐全，零外链，静态检查能过。 */
export function fakePageSource(): string {
  return [
    '<!doctype html>',
    '<html lang="zh-CN">',
    '<head>',
    '<meta charset="utf-8">',
    '<title>梯形面积公式的由来</title>',
    '<style>body{margin:0;font-family:sans-serif;background:#fafafc}.wrap{padding:12px}.caption{min-height:2.5em;font-size:15px}</style>',
    '</head>',
    '<body>',
    '<div class="wrap">',
    '<svg id="scene" viewBox="0 0 600 360" role="img" aria-label="梯形拼成平行四边形">',
    '<g id="fig"></g>',
    '</svg>',
    '<p class="caption" id="caption"></p>',
    '<div>',
    '<button id="prev" type="button">上一步</button>',
    '<button id="next" type="button">下一步</button>',
    '<button id="auto" type="button">自动讲解</button>',
    '</div>',
    '</div>',
    '<script>',
    'var captions = [',
    ...FAKE_CAPTIONS.map((caption) => `  ${JSON.stringify(caption)},`),
    '];',
    'function draw(stage) {',
    '  var fig = document.getElementById("fig");',
    '  var fill = ["#bcd4ec", "#9fc1e4", "#7fb3ff"][stage] || "#7fb3ff";',
    '  var parts = "";',
    '  if (stage === 0) {',
    '    parts = \'<polygon points="150,260 250,140 350,140 450,260" fill="\' + fill + \'" stroke="#345" />\';',
    '  } else if (stage === 1) {',
    '    parts = \'<polygon points="150,260 250,140 350,140 450,260" fill="#bcd4ec" stroke="#345" />\';',
    '    parts += \'<polygon points="450,260 350,140 550,140 650,260" fill="\' + fill + \'" stroke="#345" />\';',
    '    parts += \'<text x="330" y="300" font-size="20">底 = 4 + 10 = 14 厘米</text>\';',
    '  } else {',
    '    parts = \'<polygon points="150,260 250,140 350,140 450,260" fill="#bcd4ec" stroke="#345" />\';',
    '    parts += \'<polygon points="450,260 350,140 550,140 650,260" fill="#bcd4ec" stroke="#345" />\';',
    '    parts += \'<text x="300" y="80" font-size="22">14 × 12 ÷ 2 = 84 平方厘米</text>\';',
    '  }',
    '  fig.innerHTML = parts;',
    '  document.getElementById("caption").textContent = captions[stage];',
    '}',
    'window.learnaStages = function () { return captions.length; };',
    'window.learnaGo = function (i) { draw(i); return captions[i]; };',
    'draw(0);',
    '</script>',
    '</body>',
    '</html>',
  ].join('\n')
}

/** 替身会演出的失败路径（缺省全不开启，即好路径）。 */
export interface FakeFreePageOptions {
  /** 解题就说这道题算不了。 */
  unanswerable?: boolean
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

/** 按旋钮出题的替身 ask：solve 永远是同一份独立解题，write/rewrite 按旋钮和次数演。 */
export function createFakeFreePageAsk(options: FakeFreePageOptions = {}): FreePageAsk {
  let writes = 0
  return async (tag, input) => {
    const isStamp = isStampProblem(input)
    if (tag === 'solve') {
      if (options.unanswerable) {
        return { answerable: false, reason: '这道题缺条件，算不出结果' }
      }
      return isStamp ? STAMP_SOLVE : FAKE_SOLVE
    }
    writes += 1
    if (options.notVisualizable) {
      return { visualizable: false, reason: '这道题是概念解释，不合适用动画来讲' }
    }
    const mismatch = options.valueMismatch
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
        texts: [caption],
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
