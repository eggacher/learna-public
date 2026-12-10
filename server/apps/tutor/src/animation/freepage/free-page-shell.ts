/**
 * 自由页可信外壳（S23 步 5，方案乙）：交付的仍是一个 HTML 文件，外壳是我们写的
 * （卡片外观、字幕、上一步/下一步、自动讲解、声音开关默认关、高度上报、朗读桥接），
 * 模型页面放进 `<iframe sandbox="allow-scripts">`，srcdoc 由引导脚本经 property 赋值。
 *
 * 安全面按步 5 安全评审（2026-11-26 用户拍板 A–E，意见回写切片卡）：
 * - A 沙箱只给 allow-scripts（无 same-origin/top-navigation/popups/forms）；
 * - B 双层 CSP 禁一切外部请求，img-src 连 data: 也不给（页面只用 SVG+CSS），不信任页面自带声明；
 * - C 页面 HTML 以 JSON 字面量嵌入外壳脚本（embedJson 防 `</script>` 逃逸），`frame.srcdoc =` 赋值
 *   不经 HTML 属性转义；
 * - D 握手校验 event.source + 消息形状，幕数钳到 MAX_STAGES，字幕/错误文本截断；
 * - E 4 秒没收到 ready 或收到 error → 停用按钮 + 卡内提示；App↔外壳仍只有 learna-tts 一种消息。
 *
 * 页面侧脚本与外壳脚本是纯 JS 字符串（与 engine-shell 插件同一做法）：渲染时拼进 HTML，
 * 单测里在 node:vm 用假 DOM 跑握手状态机（外壳字符串断言 + 运行时冒烟见 free-page-shell.spec.ts）。
 */
import { MAX_STAGES } from './static-checks'

/** 外壳（我们写的页面）的 CSP：一切外部请求禁止，只有内联脚本/样式；frame-src about: 放行 srcdoc 内嵌框。 */
export const FREE_PAGE_SHELL_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'none'; " +
  "connect-src 'none'; form-action 'none'; frame-src about:; base-uri 'none'; object-src 'none'"

/** 模型页面（注入的 meta CSP）：比外壳多锁 frame-src（不许再套内嵌框）；与继承自外壳的 CSP 相交生效。 */
export const FREE_PAGE_FRAME_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'none'; " +
  "connect-src 'none'; form-action 'none'; frame-src 'none'; base-uri 'none'; object-src 'none'"

/** 握手超时：几秒内没收到「有几幕」就判页面失败（评审 E，研究值 4 秒）。 */
export const READY_TIMEOUT_MS = 4000
/** 自动讲解的幕间间隔（与现有外壳一致）。 */
export const AUTO_STEP_INTERVAL_MS = 2600
/** 字幕与 TTS 文本的上限：模型页面报多长都不照单全收（评审 D）。 */
export const CAPTION_MAX_CHARS = 200
/** 页面错误详情进卡内提示的上限。 */
export const PAGE_ERROR_MAX_CHARS = 160

export interface FreePageShellInput {
  /** 卡片标题（题目标题，来自写页面结果或调用方）。 */
  title: string
  /** 题面原文，展示在标题下方。 */
  problemText: string
  /** 模型生成的页面 HTML（已过静态检查与翻幕冒烟），原样嵌入外壳。 */
  pageHtml: string
}

/** JSON 里的 < 必须转义，防止页面内容含 `</script>` 截断外壳脚本块（安全红线，与 engine-shell 同一做法）。 */
function embedJson(value: string): string {
  return JSON.stringify(value).replace(/</g, '\\u003c')
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/**
 * 注进模型页面的引导脚本：只做三件事（切片卡定稿）——
 * 加载后报「有几幕」；翻幕优先调页面的 learnaPlay，旧页面回退 learnaGo；页面出错时报告外壳。
 * 消息名 learna-page:ready / go / caption / error（步 0 真机已验证）。
 */
export const PAGE_BOOTSTRAP_JS = `"use strict";
(function () {
  function post(message) { parent.postMessage(JSON.stringify(message), "*"); }
  window.addEventListener("error", function (event) {
    post({ type: "learna-page:error", message: String(event.message || event) });
  });
  window.addEventListener("unhandledrejection", function (event) {
    post({ type: "learna-page:error", message: "Promise 被拒绝：" + String(event.reason) });
  });
  function reportHeight() {
    if (!document.body) { return; }
    post({ type: "learna-page:height", height: Math.ceil(document.body.getBoundingClientRect().height) });
  }
  function announce() {
    try {
      var count = window.learnaStages();
      post({ type: "learna-page:ready", stageCount: count });
      reportHeight();
      if (window.ResizeObserver && document.body) {
        new window.ResizeObserver(reportHeight).observe(document.body);
      }
    } catch (error) {
      post({ type: "learna-page:error", message: "learnaStages 不可用：" + error });
    }
  }
  if (document.readyState === "complete") { setTimeout(announce, 0); }
  else { window.addEventListener("load", announce); }
  /* 只听外壳（父窗口）的指令：event.source 不是 parent 的一概不理（安全评审 D）。 */
  window.addEventListener("message", function (event) {
    if (event.source !== parent) { return; }
    var data = event.data;
    if (typeof data === "string") { try { data = JSON.parse(data); } catch (ignore) { return; } }
    if (!data || data.type !== "learna-page:go" || typeof data.stage !== "number" || !isFinite(data.stage)) { return; }
    try {
      /* 旧快照没有播放入口，继续使用原来的即时翻幕函数。 */
      var play = typeof window.learnaPlay === "function" ? window.learnaPlay : window.learnaGo;
      var caption = play(data.stage);
      post({ type: "learna-page:caption", stage: data.stage, text: caption == null ? "" : String(caption) });
      setTimeout(reportHeight, 0);
    } catch (error) {
      post({ type: "learna-page:error", message: "翻幕(" + data.stage + ") 失败：" + error });
    }
  });
})();`

/** 外壳运行时脚本：握手状态机、分幕按钮、自动讲解、声音开关、失败提示、高度上报。 */
export const SHELL_RUNTIME_JS = `"use strict";
(function () {
  var frame = document.getElementById("page");
  var shell = { ready: false, stageCount: 0, stage: -1, soundOn: false, auto: false, autoTimer: null, readyTimer: null, lastCaption: "" };
  var limits = SHELL_LIMITS;

  /* App↔外壳仍只有 learna-tts 一种消息（切片卡定稿）；高度上报沿用现有外壳的裸数字。 */
  function ttsSend(message) {
    if (window.ReactNativeWebView) { window.ReactNativeWebView.postMessage(JSON.stringify(message)); }
  }
  function speakCaption(text) {
    if (!shell.soundOn || !text) { return; }
    ttsSend({ type: "learna-tts", action: "speak", text: text });
  }
  function stopSpeaking() { ttsSend({ type: "learna-tts", action: "stop" }); }
  function disableAll() {
    document.getElementById("prev").disabled = true;
    document.getElementById("next").disabled = true;
    document.getElementById("auto").disabled = true;
  }
  function failPage(reason) {
    if (shell.readyTimer) { clearTimeout(shell.readyTimer); shell.readyTimer = null; }
    if (shell.auto) { stopAuto(); }
    shell.ready = false;
    disableAll();
    var box = document.getElementById("pagefail");
    box.style.display = "block";
    box.textContent = "动画页面出了问题：" + reason + "。请关闭后重新打开。";
  }
  function markButtons() {
    document.getElementById("prev").disabled = shell.stage <= 0;
    document.getElementById("next").disabled = shell.stage >= shell.stageCount - 1;
    document.getElementById("auto").disabled = shell.stageCount < 2;
  }
  function goTo(index) {
    if (index < 0 || index >= shell.stageCount) { return; }
    shell.stage = index;
    frame.contentWindow.postMessage(JSON.stringify({ type: "learna-page:go", stage: index }), "*");
    markButtons();
  }
  function stopAuto() {
    shell.auto = false;
    if (shell.autoTimer) { clearTimeout(shell.autoTimer); shell.autoTimer = null; }
    stopSpeaking();
    document.getElementById("auto").textContent = "▶ 自动讲解";
  }
  function stepAuto() {
    if (!shell.auto) { return; }
    if (shell.stage >= shell.stageCount - 1) { stopAuto(); return; }
    goTo(shell.stage + 1);
    shell.autoTimer = setTimeout(stepAuto, limits.autoStepIntervalMs);
  }

  /* 只认内嵌框来的消息：source 不是 frame.contentWindow 的一概不理（安全评审 D）。 */
  window.addEventListener("message", function (event) {
    if (event.source !== frame.contentWindow) { return; }
    var data = event.data;
    if (typeof data === "string") {
      try { data = JSON.parse(data); } catch (ignore) { return; }
    }
    if (!data || typeof data !== "object") { return; }
    if (data.type === "learna-page:ready") {
      var claimed = data.stageCount;
      if (typeof claimed !== "number" || !isFinite(claimed) || claimed < 1) { failPage("页面报的幕数不对"); return; }
      if (shell.readyTimer) { clearTimeout(shell.readyTimer); shell.readyTimer = null; }
      shell.ready = true;
      /* 幕数钳到上限：页面谎报大数也不给撑爆外壳 DOM 的机会（安全评审 D）。 */
      shell.stageCount = Math.min(Math.floor(claimed), limits.maxStages);
      goTo(0);
    } else if (data.type === "learna-page:height") {
      /* 内页不可信：高度只接受有限数字并钳制，避免撑爆外壳。 */
      if (typeof data.height === "number" && isFinite(data.height)) {
        frame.style.height = Math.max(300, Math.min(1200, Math.ceil(data.height))) + "px";
      }
    } else if (data.type === "learna-page:caption") {
      var text = typeof data.text === "string" ? data.text : "";
      shell.lastCaption = text.slice(0, limits.captionMaxChars);
      document.getElementById("caption").textContent = shell.lastCaption;
      speakCaption(shell.lastCaption);
    } else if (data.type === "learna-page:error") {
      var detail = typeof data.message === "string" ? data.message : "未知错误";
      failPage(detail.slice(0, limits.errorMaxChars));
    }
  });

  /* 握手超时：几秒内没收到「有几幕」就在卡里提示并停用按钮（评审 E）。 */
  shell.readyTimer = setTimeout(function () {
    if (!shell.ready) { failPage("页面没有按时就绪"); }
  }, limits.readyTimeoutMs);

  document.getElementById("prev").addEventListener("click", function () {
    if (shell.auto) { stopAuto(); }
    goTo(shell.stage - 1);
  });
  document.getElementById("next").addEventListener("click", function () {
    if (shell.auto) { stopAuto(); }
    goTo(shell.stage + 1);
  });
  document.getElementById("auto").addEventListener("click", function () {
    if (shell.auto) { stopAuto(); return; }
    shell.auto = true;
    document.getElementById("auto").textContent = "⏸ 停止讲解";
    /* 自动讲解是显式手势：顺手开声（与现有外壳一致）。 */
    if (!shell.soundOn) {
      shell.soundOn = true;
      document.getElementById("soundBtn").textContent = "🔊 声音：开";
    }
    stepAuto();
  });
  document.getElementById("soundBtn").addEventListener("click", function () {
    shell.soundOn = !shell.soundOn;
    document.getElementById("soundBtn").textContent = shell.soundOn ? "🔊 声音：开" : "🔇 声音：关";
    if (shell.soundOn) { speakCaption(shell.lastCaption); }
    else { stopAuto(); stopSpeaking(); }
  });

  /* 模型页面 HTML 以 JSON 字面量嵌入，property 赋值不经 HTML 属性解析（安全评审 C）。 */
  frame.srcdoc = PAGE_HTML;

  /* WebView 高度上报（与现有外壳同一做法；浏览器里没有 RN 桥，no-op）。 */
  if (window.ResizeObserver) {
    new ResizeObserver(function () {
      if (window.ReactNativeWebView) {
        window.ReactNativeWebView.postMessage(String(Math.ceil(document.body.getBoundingClientRect().height)));
      }
    }).observe(document.body);
  }
})();`

/**
 * 给模型页面注入外壳要求的 meta CSP 与引导脚本。
 * 注入位置在文档最前（CSP）和 body 结束前（引导脚本）；就算页面自己带了宽 CSP，
 * 多份 CSP 按相交生效，我们的最严，只会更紧不会变松。
 * 静态检查拦外链、翻幕冒烟 route 全拦，这里是浏览器机制层面的兜底（安全评审 B）。
 */
function injectGuideIntoPage(pageHtml: string): string {
  const cspMeta = `<meta http-equiv="Content-Security-Policy" content="${FREE_PAGE_FRAME_CSP}">`
  const bootstrapTag = `<script>${PAGE_BOOTSTRAP_JS}</script>`
  let injected = pageHtml
  const headOpen = /<head[^>]*>/i.exec(injected)
  if (headOpen) {
    const at = headOpen.index + headOpen[0].length
    injected = injected.slice(0, at) + cspMeta + injected.slice(at)
  } else {
    // 没有 <head> 就顶在最前：Chrome 对 head 外的 meta CSP 也会应用，且继承自外壳的 CSP 兜底。
    injected = cspMeta + injected
  }
  const bodyClose = /<\/body>/i.exec(injected)
  if (bodyClose) {
    const at = bodyClose.index
    injected = injected.slice(0, at) + bootstrapTag + injected.slice(at)
  } else {
    injected += bootstrapTag
  }
  return injected
}

/** 外壳的卡片样式（步 0 真机验证过的布局：触摸目标 ≥48px、字幕区固定最小高度防跳动）。 */
const SHELL_STYLE = `
  * { box-sizing: border-box; margin: 0; padding: 0; -webkit-tap-highlight-color: transparent; }
  html, body { background: #F7F8FA; }
  body { font: 15px/1.8 -apple-system, "PingFang SC", "HarmonyOS Sans SC", "Noto Sans CJK SC", sans-serif;
         color: #2B2F36; padding: 14px 14px 18px; max-width: 520px; margin: 0 auto; }
  .card { background: #FFFFFF; border-radius: 14px; padding: 14px; margin-bottom: 12px;
          box-shadow: 0 1px 3px rgba(30,40,60,.08); }
  h1 { font-size: 17px; }
  .title-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  #soundBtn { flex: none; background: #EDF0F6; color: #5A6272; min-height: 36px; font-size: 13px;
              padding: 0 12px; border-radius: 10px; }
  .badge { display: inline-block; font-size: 11px; color: #8892A6; border: 1px solid #D9DEE8;
           border-radius: 999px; padding: 1px 8px; vertical-align: 2px; margin-left: 6px; }
  .problem { color: #4A505C; }
  #caption { min-height: 72px; font-size: 15px; }
  #page { display: block; width: 100%; height: 300px; border: none; border-radius: 10px;
          background: #FFFFFF; border: 1px solid #E3E7EF; margin-top: 8px; }
  #pagefail { display: none; margin-top: 10px; background: #FDECEC; border: 1px solid #F0C4C4;
              color: #C0392B; border-radius: 12px; padding: 10px 12px; font-size: 14px; }
  .btns { display: flex; gap: 10px; margin-top: 12px; }
  button { font: inherit; border: none; border-radius: 12px; min-height: 48px; padding: 0 16px; }
  #prev, #next { flex: 1; background: #EDF0F6; color: #5A6272; }
  #auto { flex: 1.4; background: #4A78E8; color: #FFFFFF; font-weight: 600; }
  button:disabled { opacity: 0.45; }
`

/** 渲染自由页卡片的外壳 HTML：出卡存 OSS、App WebView 加载的就是这份文件。 */
export function renderFreePageShellHtml(input: FreePageShellInput): string {
  const title = escapeHtml(input.title)
  const problem = escapeHtml(input.problemText)
  const pageWithGuide = injectGuideIntoPage(input.pageHtml)
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${FREE_PAGE_SHELL_CSP}">
<title>${title}</title>
<style>${SHELL_STYLE}</style>
</head>
<body>

<div class="card">
  <div class="title-row">
    <h1>${title} <span class="badge">动画讲解</span></h1>
    <button id="soundBtn">🔇 声音：关</button>
  </div>
  <p class="problem">${problem}</p>
</div>

<div class="card">
  <div id="caption">（等待页面就绪…）</div>
  <iframe id="page" sandbox="allow-scripts" title="动画画面"></iframe>
  <div id="pagefail"></div>
</div>

<div class="card">
  <div class="btns">
    <button id="prev" disabled>上一步</button>
    <button id="auto" disabled>▶ 自动讲解</button>
    <button id="next" disabled>下一步</button>
  </div>
</div>

<script>
var SHELL_LIMITS = { maxStages: ${MAX_STAGES}, captionMaxChars: ${CAPTION_MAX_CHARS}, errorMaxChars: ${PAGE_ERROR_MAX_CHARS}, readyTimeoutMs: ${READY_TIMEOUT_MS}, autoStepIntervalMs: ${AUTO_STEP_INTERVAL_MS} };
var PAGE_HTML = ${embedJson(pageWithGuide)};
${SHELL_RUNTIME_JS}
</script>
</body>
</html>`
}
