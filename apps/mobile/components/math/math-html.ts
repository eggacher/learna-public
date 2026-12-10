/** 数学富文本：保留文字，渲染显式 LaTeX，并兼容历史分数和中文带分数。 */
import katex from "katex";
import { mathCss } from "./bundled-css";

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);
}
function renderFormula(text: string, displayMode = false): string {
  return katex.renderToString(text, { displayMode, throwOnError: false, trust: false, maxExpand: 200, output: "htmlAndMathml" });
}
function renderLegacy(text: string): string {
  const expression = /(?<![\d/])(-?\d+又\d+\/\d+|\d+\/\d+)(?![\d/])/g;
  let output = "";
  let offset = 0;
  for (const match of text.matchAll(expression)) {
    output += escapeHtml(text.slice(offset, match.index));
    const [whole, fraction] = match[0].includes("又") ? match[0].split("又") : ["", match[0]];
    const [numerator, denominator] = fraction.split("/");
    output += renderFormula(`${whole}\\frac{${numerator}}{${denominator}}`);
    offset = match.index! + match[0].length;
  }
  return output + escapeHtml(text.slice(offset));
}
export function mathBody(text: string): string {
  // 候选题干按字符截断时可能切断行内公式；只修复带省略号的片段，避免改写普通输入。
  text = text.replace(
    /(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$|\\\([\s\S]+?\\\)|\\\[[\s\S]+?\\\])|\$(?!\$)([^$\n]*?)\.\.\./g,
    (match, complete: string | undefined, formula: string | undefined) => {
      if (complete || formula === undefined) {
        return match;
      }
      return `$${formula.replace(/[\^_]$/, "")}$...`;
    },
  );
  const expression = /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$|\\\(([\s\S]+?)\\\)|\\\[([\s\S]+?)\\\]/g;
  let output = "";
  let offset = 0;
  for (const match of text.matchAll(expression)) {
    output += renderLegacy(text.slice(offset, match.index));
    output += renderFormula(match[1] ?? match[2] ?? match[3] ?? match[4], Boolean(match[1] ?? match[4]));
    offset = match.index! + match[0].length;
  }
  return output + renderLegacy(text.slice(offset));
}
export function mathDocument(text: string, color: string, bold = false, fontSize = 16): string {
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${mathCss}\nhtml,body{margin:0;padding:0;background:transparent}body{font: ${bold ? "600" : "400"} ${fontSize}px/1.9 sans-serif;color:${color};overflow-wrap:anywhere;white-space:pre-wrap}.katex{font-size:1.1em;white-space:normal}.katex-display{overflow-x:auto;overflow-y:hidden;padding:6px 0;margin:6px 0}#content{padding:4px 0}</style></head><body><div id="content">${mathBody(text)}</div><script>function measure(){window.ReactNativeWebView&&window.ReactNativeWebView.postMessage(String(document.getElementById('content').getBoundingClientRect().height))}new ResizeObserver(measure).observe(document.getElementById('content'));document.fonts.ready.then(measure);</script></body></html>`;
}
