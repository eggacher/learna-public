/**
 * 静态检查（S23 步 3，移植研究代码 gen-check.mjs 里不依赖浏览器的部分，规则不变）：
 * 页面源文能不能独立运行、有没有偷连外面、模型返回的 JSON 本身像不像个样子。
 * 逐幕实跑的运行时检查在步 4 接入无头浏览器后加（runtimeChecks / combineChecks）。
 */

/** 写页面输出上限 24000 token，换算成字符留了余量；上限照研究值。 */
export const MAX_HTML = 30000
export const MAX_STAGES = 8
export const MIN_STAGES = 2

/** 模型返回的 JSON（gen-write 的输出结构）。字段都以 unknown 收，先过 shapeChecks 再用。 */
export interface FreePageAnswer {
  visualizable?: boolean
  reason?: string
  truncated?: boolean
  /** 写页面这一跳的软失败（没返回内容/被截断/不是完整 JSON）：按一条问题退回重写。 */
  writeFailed?: boolean
  writeFailure?: string
  title?: string
  html?: string
  facts?: {
    givens?: unknown[]
    results?: unknown[]
  }
}

/** 去掉注释，免得注释里的网址被当成外链，也免得有人把检查要找的东西藏进注释里。 */
function stripComments(html: string): string {
  return html.replace(/<!--[\s\S]*?-->/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ')
}

export function staticChecks(html: unknown): string[] {
  const errors: string[] = []
  if (typeof html !== 'string' || html.trim().length === 0) {
    return ['没有收到 html']
  }
  // W3C 命名空间不是外链：模型几乎每份页面都会写 xmlns="http://www.w3.org/2000/svg"，
  // 用脚本动态建图形时还会在代码里再写一遍（createElementNS），出现在哪都放行。真要联网，运行时会被拦截并记下。
  const code = stripComments(html).replace(/https?:\/\/www\.w3\.org\/[A-Za-z0-9./-]*/gi, ' ')
  if (!code.includes('<svg')) {
    errors.push('页面里没有 <svg> 画面')
  }
  if (!/<script[\s>]/.test(code)) {
    errors.push('页面里没有脚本')
  }
  if (/https?:\/\//i.test(code) || /\/\/[a-z0-9.-]+\.[a-z]{2,}/i.test(code)) {
    errors.push('页面里有外部链接：必须零外链')
  }
  if (/@import|<link\b|\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|\bimport\s*\(|\bsrc\s*=|<canvas|<img|<iframe/i.test(code)) {
    errors.push('页面引用了外部资源、会发网络请求，或者用了 canvas/img（只能用内联 SVG 画图）')
  }
  if (html.length > MAX_HTML) {
    errors.push(`页面太长：${html.length} 个字符，上限 ${MAX_HTML}`)
  }
  return errors
}

/** 模型返回的 JSON 本身要先像个样子。 */
export function shapeChecks(answer: unknown): string[] {
  const errors: string[] = []
  if (!answer || typeof answer !== 'object') {
    return ['返回的不是 JSON 对象']
  }
  const record = answer as FreePageAnswer
  if (record.writeFailed === true) {
    const note = typeof record.writeFailure === 'string' && record.writeFailure ? record.writeFailure : '模型没有返回可用内容'
    return [`这次没能拿到页面：${note}。请重新写一版完整页面，整页控制在 1.2 万字符以内`]
  }
  if (record.truncated === true) {
    return ['上一版输出太长，被截断了，没有收到完整页面。请写得更紧凑：样式从简、去掉重复和多余元素，整页控制在 1.2 万字符以内']
  }
  if (record.visualizable === false) {
    // 「这道题不适合动画」是正当回答（自由页道按 NOT_SUPPORTED 处理），带了原因就不算形状错误。
    return typeof record.reason === 'string' && record.reason.trim().length > 0 ? [] : ['visualizable 是 false 时要说清原因 reason']
  }
  if (record.visualizable !== true) {
    return ['没有 visualizable: true']
  }
  if (typeof record.html !== 'string') {
    errors.push('html 不是字符串')
  }
  if (typeof record.title !== 'string' || record.title.trim().length === 0) {
    errors.push('缺标题 title')
  }
  const facts = record.facts
  if (!facts || typeof facts !== 'object') {
    errors.push('缺 facts')
  } else {
    if (!Array.isArray(facts.givens)) {
      errors.push('facts.givens 要是数组')
    }
    if (!Array.isArray(facts.results) || facts.results.length === 0) {
      errors.push('facts.results 要是数组，至少列出这条动画得出的结论')
    }
  }
  return errors
}
