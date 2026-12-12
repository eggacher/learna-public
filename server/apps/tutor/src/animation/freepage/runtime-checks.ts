/**
 * 逐幕实跑检查（S23 步 3，移植研究代码 gen-check.mjs 的 combineChecks，规则不变）：
 * 在无头浏览器里把每一幕翻一遍，不信模型自己的描述——页面有没有报错、有没有偷发请求、
 * 每一幕是不是真的画了东西、幕与幕之间有没有变化、结论有没有真的讲给孩子听。
 *
 * 运行时数据的采集（浏览器里的 route/evaluate）在步 4 的 FreePageRunner 实现；这里只定数据形状与判定规则。
 */
import { captionContainsValue } from './caption-check'
import { MAX_STAGES, MIN_STAGES, type FreePageAnswer } from './static-checks'

/**
 * 浏览器实跑一页的端口：真实实现走 playwright-core（步 4），起不了浏览器要抛错（判不过）；
 * 单测与替身给脚本化 runner。
 */
export type FreePageRunner = (html: string) => Promise<FreePageRuntime>

/** 浏览器里实跑一页得到的原始数据（gen-check.mjs runtimeChecks 的返回形状）。 */
export interface FreePageRuntime {
  /** 页面运行报错（pageerror + console.error），截短到 200 字。 */
  pageErrors: string[]
  /** 被拦截的网络请求（一律拦截并记下）。 */
  requests: string[]
  /** 页面里 id="learna-facts" 的 JSON 原文。 */
  pageFactsRaw: string
  /** learnaStages() 的返回；不是整数记 null。 */
  stageCount: number | null
  stages: FreePageStageView[]
}

export interface FreePageStageView {
  index: number
  caption: string
  svg: boolean
  /** 本幕结束时 svg 的 innerHTML（幕间变化比对用）。 */
  svgHtml: string
  texts: string[]
  shapes: number
  paintedRatio: number
  /** 图形或文字超出 SVG 视口，只记录供离线复核，不拦出卡。 */
  outOfBounds?: string[]
}

/**
 * 翻幕检查的综合判定：ok 为 false 时 errors 里是交给模型去改的具体问题。
 * conclusionErrors 是其中「结论没讲给孩子听」的那几条（S34 步骤表用）：它们说明的是结论没说清，
 * 不是页面跑不起来——页面跑得起来但没说出答案，该算「核对结论」没通过，而不是「跑页面」没通过。
 */
export interface CombinedRuntimeCheck {
  ok: boolean
  errors: string[]
  conclusionErrors: string[]
}

function factEntries(list: unknown): Record<string, unknown>[] {
  return (Array.isArray(list) ? list : []).filter(
    (entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === 'object' && (entry.value !== undefined || entry.expr !== undefined),
  )
}

/** 把 facts 注进页面（研究的口径：模型不用往页面里写 facts，程序会自己加进去）。 */
export function injectFacts(html: string, facts: unknown): string {
  const tag = `<script type="application/json" id="learna-facts">${JSON.stringify(facts ?? {})}</script>`
  const injected = html.replace(/<script type="application\/json" id="learna-facts">[\s\S]*?<\/script>/, tag)
  return injected === html ? html.replace(/<body([^>]*)>/i, `<body$1>\n${tag}`) : injected
}

export function combineChecks(answer: FreePageAnswer, runtime: FreePageRuntime): CombinedRuntimeCheck {
  const errors: string[] = []
  const conclusionErrors: string[] = []
  const stages = runtime.stages ?? []
  if (runtime.pageErrors.length > 0) {
    errors.push(`页面运行出错：${runtime.pageErrors.slice(0, 3).join('；')}`)
  }
  if (runtime.requests.length > 0) {
    errors.push(`页面运行时请求了外部资源（已拦截）：${runtime.requests.slice(0, 3).join('；')}`)
  }
  if (runtime.stageCount === null) {
    errors.push('页面没有提供 window.learnaStages()，或者它没有返回一个整数')
  } else if (runtime.stageCount < MIN_STAGES || runtime.stageCount > MAX_STAGES) {
    errors.push(`幕数是 ${runtime.stageCount}，应当在 ${MIN_STAGES} 到 ${MAX_STAGES} 幕之间`)
  }
  for (const stage of stages) {
    const name = `第 ${stage.index + 1} 幕`
    if (!stage.svg) {
      errors.push(`${name}：页面上没有 <svg>`)
      continue
    }
    if (!stage.caption.trim()) {
      errors.push(`${name}：learnaGo 返回的讲解词是空的`)
    }
    if (stage.shapes === 0) {
      // 只有文字/emoji 的幕也算「没画出来」：检查只认几何图形。分开说，模型才知道该改什么
      // ——此前统一说「画面上是空白的」，模型以为自己画了 emoji 阵列，照原样再写一遍也过不了。
      errors.push(
        stage.texts.length > 0
          ? `${name}：只有文字和 emoji，没有画出任何图形；文字和 emoji 只能做标注，不能代替图形。请用 rect、circle、path、line 这类 SVG 图形把这一幕讲到的对象画出来`
          : `${name}：画面上是空白的，没有看到任何图形`,
      )
    } else if (stage.paintedRatio < 0.005) {
      errors.push(`${name}：画的东西太小，几乎看不见`)
    }
    // 最后一幕常是「所以……」的总结，画面不动只换讲解词，可以；中间的幕必须各有看得见的变化。
    const isLast = stage.index === Math.min(runtime.stageCount ?? MAX_STAGES + 2, MAX_STAGES + 2) - 1
    if (stage.index > 0 && stage.svgHtml === stages[stage.index - 1].svgHtml && !isLast) {
      errors.push(`${name}：画面和上一幕完全一样。每一幕都要有看得见的变化（高亮、移动、出现新的图形或标注）；如果这一幕没有新的画面内容，就把它并进上一幕`)
    }
  }
  // 结论必须真的说给孩子听：facts.results 里的每个数值都要在某一幕讲解词里一字不差地出现。
  const captions = stages.map((stage) => stage.caption)
  for (const result of factEntries(answer.facts?.results)) {
    if (result.value !== undefined && !captionContainsValue(captions, String(result.value))) {
      const error = `facts.results 里的「${String(result.label ?? '')}」${String(result.value)} 没有明确出现在任何一幕的讲解词里：请直接说出该值；分数可写 4/6 或 6分之4`
      conclusionErrors.push(error)
      errors.push(error)
    }
  }
  let pageFacts: unknown = null
  try {
    pageFacts = JSON.parse(runtime.pageFactsRaw || 'null')
  } catch {
    pageFacts = null
  }
  if (!pageFacts) {
    errors.push('页面里没有 <script type="application/json" id="learna-facts">，或者它不是合法的 JSON')
  } else if (JSON.stringify(pageFacts) !== JSON.stringify(answer.facts)) {
    errors.push('页面里 learna-facts 的内容与 JSON 里的 facts 不一样，两边必须完全相同')
  }
  return { ok: errors.length === 0, errors, conclusionErrors }
}
