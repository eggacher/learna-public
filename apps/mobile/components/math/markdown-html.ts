/**
 * 小书童消息的富文本渲染（拍板 #10/#11）：Markdown 子集 + LaTeX → 一段离线 HTML。
 *
 * 为什么自己写而不引 markdown 库：契约只承诺「段落/加粗/列表/表格 + 公式」这几种，
 * 引一个全量渲染器会顺带打开 HTML 与代码块——那是我们自己写进提示词禁止的东西，
 * 客户端就应该认不出它。
 *
 * 转义顺序很关键：**先转义、再上格式**。反过来会让模型输出的 `<` 变成标签，
 * 而先转义不会动 `**`（不在转义集合里），也不会动 `$...$` 的定界符。
 */
import katex from 'katex'
import { mathCss } from './bundled-css'

/** 与 math-html 同口径的公式定界符：$$…$$、$…$、\(...\)、\[...\]。 */
const LATEX = /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$|\\\(([\s\S]+?)\\\)|\\\[([\s\S]+?)\\\]/g
const LEGACY_FRACTION = /(?<![\d/])(-?\d+又\d+\/\d+|\d+\/\d+)(?![\d/])/g
const HEADING = /^(#{1,6})\s+(.*)$/
const BULLET = /^\s*[-*+]\s+(.*)$/
const ORDERED = /^\s*\d+[.)]\s+(.*)$/
const TABLE_ROW = /^\s*\|(.+)\|\s*$/
const TABLE_DIVIDER_CELL = /^:?-{2,}:?$/
const QUOTE = /^\s*>\s?(.*)$/
const RULE = /^\s*(---+|\*\*\*+)\s*$/

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!)
}

function renderFormula(text: string, displayMode = false): string {
  return katex.renderToString(text, { displayMode, throwOnError: false, trust: false, maxExpand: 200, output: 'htmlAndMathml' })
}

/** 非公式片段：转义 → 加粗 → 历史分数写法（孩子作业里的「3又1/2」）。 */
function formatPlain(text: string): string {
  if (!text) return ''
  let html = escapeHtml(text).replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
  html = html.replace(LEGACY_FRACTION, (matched) => {
    const [whole, fraction] = matched.includes('又') ? matched.split('又') : ['', matched]
    const [numerator, denominator] = fraction!.split('/')
    return renderFormula(whole ? `${whole}\\frac{${numerator}}{${denominator}}` : `\\frac{${numerator}}{${denominator}}`)
  })
  return html
}

/** 行内：公式原样交给 katex（不转义，否则 `x < 5` 会变成乱码），其余片段走 formatPlain。 */
export function inlineHtml(text: string): string {
  let output = ''
  let offset = 0
  for (const match of text.matchAll(LATEX)) {
    output += formatPlain(text.slice(offset, match.index))
    output += renderFormula(match[1] ?? match[2] ?? match[3] ?? match[4]!, Boolean(match[1] ?? match[4]))
    offset = match.index! + match[0].length
  }
  return output + formatPlain(text.slice(offset))
}

/**
 * 块级：按行分批，一次只看一行属于哪种块。
 * 认不出的行一律当段落——宁可显示成文字，也不要吞掉孩子问的那句话。
 */
export function markdownBody(text: string): string {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const blocks: string[] = []
  let paragraph: string[] = []
  let list: { type: 'ul' | 'ol'; items: string[] } | null = null
  let table: string[][] | null = null
  let quote: string[] = []

  const flushParagraph = () => {
    if (paragraph.length === 0) return
    blocks.push(`<p>${paragraph.map(inlineHtml).join('<br>')}</p>`)
    paragraph = []
  }
  const flushList = () => {
    if (!list) return
    blocks.push(`<${list.type}>${list.items.map((item) => `<li>${inlineHtml(item)}</li>`).join('')}</${list.type}>`)
    list = null
  }
  const flushTable = () => {
    if (!table) return
    const [header, ...rows] = table
    const head = header ? `<thead><tr>${header.map((cell) => `<th>${inlineHtml(cell)}</th>`).join('')}</tr></thead>` : ''
    const body = rows.length > 0
      ? `<tbody>${rows.map((row) => `<tr>${row.map((cell) => `<td>${inlineHtml(cell)}</td>`).join('')}</tr>`).join('')}</tbody>`
      : ''
    blocks.push(`<table>${head}${body}</table>`)
    table = null
  }
  const flushQuote = () => {
    if (quote.length === 0) return
    blocks.push(`<blockquote>${quote.map(inlineHtml).join('<br>')}</blockquote>`)
    quote = []
  }
  const flushAll = () => {
    flushParagraph()
    flushList()
    flushTable()
    flushQuote()
  }

  for (const line of lines) {
    if (line.trim() === '') {
      flushAll()
      continue
    }
    const heading = HEADING.exec(line)
    if (heading) {
      flushAll()
      const level = Math.min(heading[1]!.length + 2, 6) // # 用 h3 起：消息里的一级标题不该比页面标题还大
      blocks.push(`<h${level}>${inlineHtml(heading[2]!)}</h${level}>`)
      continue
    }
    if (RULE.test(line)) {
      flushAll()
      blocks.push('<hr>')
      continue
    }
    const cells = TABLE_ROW.exec(line)
    if (cells) {
      flushParagraph()
      flushList()
      flushQuote()
      const row = cells[1]!.split('|').map((cell) => cell.trim())
      // 分隔行（|---|:--:|）只用来确认上一行是表头，本身不渲染
      if (isTableDivider(row)) continue
      table ??= []
      table.push(row)
      continue
    }
    flushTable()
    const bullet = BULLET.exec(line)
    if (bullet) {
      flushParagraph()
      flushQuote()
      if (list?.type !== 'ul') {
        flushList()
        list = { type: 'ul', items: [] }
      }
      list.items.push(bullet[1]!)
      continue
    }
    const ordered = ORDERED.exec(line)
    if (ordered) {
      flushParagraph()
      flushQuote()
      if (list?.type !== 'ol') {
        flushList()
        list = { type: 'ol', items: [] }
      }
      list.items.push(ordered[1]!)
      continue
    }
    flushList()
    const quoted = QUOTE.exec(line)
    if (quoted) {
      flushParagraph()
      quote.push(quoted[1]!)
      continue
    }
    flushQuote()
    paragraph.push(line)
  }
  flushAll()
  return blocks.join('')
}

function isTableDivider(row: string[]): boolean {
  return row.length > 0 && row.every((cell) => TABLE_DIVIDER_CELL.test(cell))
}

/** 一整条消息的离线文档：katex 样式内联，不联网；高度由脚本回传给 RN。 */
export function markdownDocument(text: string, color: string): string {
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${mathCss}
html,body{margin:0;padding:0;background:transparent}
body{font:400 15px/1.75 -apple-system,system-ui,sans-serif;color:${color};overflow-wrap:anywhere}
#content{padding:2px 0}
p{margin:0 0 8px}
p:last-child{margin-bottom:0}
h3,h4,h5,h6{margin:10px 0 6px;line-height:1.4;font-weight:600}
h3{font-size:17px}h4{font-size:16px}h5,h6{font-size:15px}
ul,ol{margin:0 0 8px;padding-left:20px}
li{margin:2px 0}
table{border-collapse:collapse;margin:6px 0;width:100%;font-size:14px}
th,td{border:1px solid rgba(127,127,127,0.4);padding:4px 6px;text-align:left}
th{font-weight:600}
blockquote{margin:6px 0;padding-left:10px;border-left:3px solid rgba(127,127,127,0.4);opacity:0.9}
hr{border:none;border-top:1px solid rgba(127,127,127,0.35);margin:10px 0}
.katex{font-size:1.05em;white-space:normal}
.katex-display{overflow-x:auto;overflow-y:hidden;padding:4px 0;margin:4px 0}
</style></head><body><div id="content">${markdownBody(text)}</div>
<script>
function measure(){
  var box = document.getElementById('content');
  if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(String(box.getBoundingClientRect().height));
}
new ResizeObserver(measure).observe(document.getElementById('content'));
document.fonts.ready.then(measure);
</script></body></html>`
}
