/** 在产物生成时排版裂项公式；手机只切换幕，不加载脚本、字体或网络资源。 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { renderToString } from 'katex'
import type { SceneScript } from '@learna/contracts'

let bundledCss: string | undefined
function offlineKatexCss(): string {
  if (!bundledCss) {
    const dir = dirname(require.resolve('katex/dist/katex.min.css'))
    const css = readFileSync(join(dir, 'katex.min.css'), 'utf8')
    bundledCss = css.replace(/src:url\(fonts\/([\w-]+\.woff2)\)[^}]+/g, (_, name: string) => {
      const base64 = readFileSync(join(dir, 'fonts', name)).toString('base64')
      return `src:url(data:font/woff2;base64,${base64}) format("woff2")`
    })
  }
  return bundledCss
}

function math(tex: string): string {
  return renderToString(tex, { output: 'html', trust: false, throwOnError: true })
}

// 只把模板接受的数字和运算符转为 TeX，题面其余字符保持转义后的原文。
function formatFractions(escaped: string): string {
  return escaped.replace(/(\d+)\s*\/\s*(?:[（(]\s*(\d+)\s*[×*]\s*(\d+)\s*[）)]|(\d+))/g,
    (_, n: string, a: string, b: string, d: string) => math(`\\frac{${n}}{${d ?? `${a}\\times ${b}`}}`))
}

export function fractionBoard(script: SceneScript, escapeHtml: (s: string) => string) {
  const labels = script.figures.flatMap(figure => figure.kind === 'label' ? [figure] : [])
  const stageOf = { original: 0, first: 1, last: 2, middle: 2, result: 3 }
  const rows = labels.map(({ id, text }) => {
    const stage = stageOf[id as keyof typeof stageOf]
    if (stage === undefined) {
      return ''
    }
    // 两个抵消项各自包住排版后的分式，斜线随字体和屏宽缩放，不使用固定 SVG 坐标。
    const middle = math(`\\frac{1}{${script.params.start + 1}}`)
    const content = id === 'middle'
      ? `中间项：<span class="opposite">−${middle}</span> 与 <span class="opposite">+${middle}</span>`
      : formatFractions(escapeHtml(text))
    return `<div data-step="${stage}"${stage ? ' hidden' : ''}>${content}</div>`
  })
  return {
    problem: formatFractions(escapeHtml(script.meta.problemText)),
    scene: `<div id="fraction-board">${rows.join('')}</div>`,
    css: `${offlineKatexCss()}\n.title-row{flex-wrap:wrap}.katex *{box-sizing:content-box}#fraction-board>div{padding:10px 0;line-height:2.1}.opposite{display:inline-block;position:relative}.cancelled .opposite:after{content:'';position:absolute;top:50%;left:0;right:0;border-top:2px solid #a34813;transform:rotate(-28deg)}.problem{line-height:2.1}`,
  }
}

/** 沿用引擎的分幕、重播和语音状态机，只替换算式的视觉层。 */
export const FRACTION_PLUGIN_JS = `window.__LEARNA_PLUGIN__ = {
  enterStage: function(index, beat) {
    var board = document.getElementById('fraction-board');
    board.querySelectorAll('[data-step]').forEach(function(row) { row.hidden = Number(row.dataset.step) > index; });
    board.classList.toggle('cancelled', index === SCENE.stages.length - 1);
    document.getElementById('narrative').textContent = beat.narration;
    ctx.setPrimary(index < SCENE.stages.length - 1 ? '下一步 →' : '已讲完', index === SCENE.stages.length - 1);
    if (beat.isAuto()) { return beat.speakAndWait(beat.narration); }
  },
  reset: function() { ctx.gotoStage(0); }
};`
