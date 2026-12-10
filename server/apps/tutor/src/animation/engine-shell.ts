/**
 * 场景引擎壳（S18 拍板 #7）：SceneScript → 单文件交互 HTML 的通用舞台。
 *
 * 引擎只拥有与场景无关的部分：卡片外观、分幕状态机、旁白/TTS 桥接、自动讲解、
 * 声音开关、滑杆、chips、高度上报；场景本身的富视觉由按 model 挂载的插件绘制。
 * 约束继承打样：零外部请求、只 SVG+CSS transition（软件层 WebView 可用）、
 * 触摸目标 ≥40px、声音默认静音、旁白经 learna-tts 协议交 RN 的 expo-speech。
 */
import type { SceneConstraint, SceneFigure, SceneInteraction, SceneScript } from '@learna/contracts'
import { CHICKEN_RABBIT_PLUGIN_JS } from './plugins/chicken-rabbit-plugin'
import { GENERAL_HORSE_PLUGIN_JS } from './plugins/general-horse-plugin'
import { fractionBoard, FRACTION_PLUGIN_JS } from './fraction-board'
import { GENERIC_PLUGIN_JS } from './plugins/generic-plugin'
import { GENERAL_PIECES_PLUGIN_JS } from './plugins/general-pieces-plugin'
import { GENERAL_WEDGES_PLUGIN_JS } from './plugins/general-wedges-plugin'

import { GENERAL_PIECES_MODEL } from './general/pieces-scene'
import { GENERAL_WEDGES_MODEL } from './general/wedges-scene'

export { CHICKEN_RABBIT_MODEL } from './templates/chicken-rabbit'
export { GENERAL_HORSE_MODEL } from './templates/general-horse'

/** 按 model 选插件：模板模型走富视觉插件，通用道的两种演示各有自己的插件，其余（含 auto）走通用词汇表插件。 */
function pickPluginJs(model: string): string {
  if (model === 'chicken-rabbit') return CHICKEN_RABBIT_PLUGIN_JS
  if (model === 'general-horse') return GENERAL_HORSE_PLUGIN_JS
  if (model === GENERAL_PIECES_MODEL) return GENERAL_PIECES_PLUGIN_JS
  if (model === GENERAL_WEDGES_MODEL) return GENERAL_WEDGES_PLUGIN_JS
  return GENERIC_PLUGIN_JS
}

/** JSON 里的 < 必须转义，防止题面含 `</script>` 截断脚本块（安全红线）。 */
function embedJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c')
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/** chips 由 counter figures 驱动（数学记录即读数）：插件与通用层都经引擎改值。 */
function buildChipsHtml(figures: SceneFigure[]): string {
  return figures
    .filter((figure) => figure.kind === 'counter')
    .map(
      (figure) =>
        `<span class="chip" id="chip-${figure.id}">${escapeHtml(figure.label)} <b id="chipb-${figure.id}">${escapeHtml(String(figure.value))}</b></span>`,
    )
    .join('\n    ')
}

/** 滑杆行由 interactions 驱动；中文标签由插件补（paramLabels），缺省用参数名。 */
type RangeSlider = SceneInteraction & { type: 'slider'; constraint: Extract<SceneConstraint, { kind: 'range' }> }

function isRangeSlider(interaction: SceneInteraction): interaction is RangeSlider {
  return interaction.type === 'slider' && interaction.constraint.kind === 'range'
}

function buildSlidersHtml(script: SceneScript): string {
  return script.interactions
    .filter(isRangeSlider)
    .map((interaction) => {
      const constraint = interaction.constraint
      const step = constraint.step ?? 1
      const initial = script.params[interaction.target] ?? constraint.min
      return `<div class="slider-row" data-param="${escapeHtml(interaction.target)}">
        <label for="slider-${escapeHtml(interaction.target)}" id="sliderlabel-${escapeHtml(interaction.target)}">${escapeHtml(interaction.target)}</label>
        <input id="slider-${escapeHtml(interaction.target)}" type="range" min="${constraint.min}" max="${constraint.max}" step="${step}" value="${initial}">
        <output id="sliderout-${escapeHtml(interaction.target)}">${initial}</output>
      </div>`
    })
    .join('\n      ')
}

const PAGE_CSS = `* { box-sizing: border-box; margin: 0; padding: 0; -webkit-tap-highlight-color: transparent; }
  html, body { background: #F7F8FA; }
  body { font: 15px/1.8 -apple-system, "PingFang SC", "HarmonyOS Sans SC", "Noto Sans CJK SC", sans-serif;
         color: #2B2F36; padding: 14px 14px 18px; max-width: 520px; margin: 0 auto; }
  .card { background: #FFFFFF; border-radius: 14px; padding: 14px; margin-bottom: 12px;
          box-shadow: 0 1px 3px rgba(30,40,60,.08); }
  h1 { font-size: 17px; margin-bottom: 6px; }
  .title-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  #soundBtn, #autoBtn { flex: none; background: #EDF0F6; color: #5A6272; min-height: 36px; font-size: 13px;
              padding: 0 12px; border-radius: 10px; }
  .title-actions { display: flex; gap: 8px; }
  .badge { display: inline-block; font-size: 11px; color: #8892A6; border: 1px solid #D9DEE8;
           border-radius: 999px; padding: 1px 8px; vertical-align: 2px; margin-left: 6px; }
  .problem { color: #4A505C; }
  .scene-wrap { position: relative; }
  #scene { display: block; width: 100%; touch-action: none; user-select: none; }
  .drag-hint { margin-top: 6px; font-size: 12px; color: #8892A6; text-align: center; }
  .chips { display: flex; gap: 8px; margin-top: 10px; flex-wrap: wrap; }
  .chip { background: #F1F3F8; border-radius: 10px; padding: 4px 10px; font-size: 13px; color: #3C4350; }
  .chip b { color: #2B62D9; font-variant-numeric: tabular-nums; }
  .chip.warn { background: #FDEEE2; } .chip.warn b { color: #D9541B; }
  .chip.ok { background: #E9F6EC; } .chip.ok b { color: #2E8B4F; }
  .chip.bad { background: #FDECEC; } .chip.bad b { color: #C0392B; }
  #narrative { min-height: 96px; font-size: 15px; }
  #narrative .formula { color: #2B62D9; font-weight: 600; }
  #narrative .mirror { color: #7A5CD6; font-weight: 600; }
  #conclusion { display: none; margin-top: 10px; background: #F0F6FF; border: 1px solid #CBDDF8;
                border-radius: 12px; padding: 10px 12px; font-size: 15px; }
  #conclusion.show { display: block; }
  .controls { margin-top: 2px; }
  .slider-row { display: flex; align-items: center; gap: 10px; margin: 10px 0; }
  .slider-row label { width: 92px; flex: none; font-size: 14px; color: #4A505C; }
  .slider-row output { width: 56px; flex: none; text-align: right; font-weight: 600; color: #2B62D9;
                       font-variant-numeric: tabular-nums; }
  input[type=range] { flex: 1; height: 40px; accent-color: #4A78E8; }
  .btns { display: flex; gap: 10px; margin-top: 12px; }
  button { font: inherit; border: none; border-radius: 12px; min-height: 48px; padding: 0 16px; }
  #primary { flex: 1; background: #4A78E8; color: #FFFFFF; font-size: 16px; font-weight: 600; }
  #primary:active { background: #3A63C4; }
  #primary:disabled { background: #B9C6E4; }
  #reset { flex: none; background: #EDF0F6; color: #5A6272; }`

export function renderSceneHtml(script: SceneScript): string {
  const board = script.meta.model === 'fraction-telescope' ? fractionBoard(script, escapeHtml) : null
  const markup = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(script.meta.title)}</title>
<style>
  ${PAGE_CSS}
  ${board?.css ?? ''}
</style>
</head>
<body>

<div class="card">
  <div class="title-row">
    <h1>${escapeHtml(script.meta.title)} <span class="badge">交互讲解</span></h1>
    <div class="title-actions">
      <button id="autoBtn">▶ 自动讲解</button>
      <button id="soundBtn">🔇 声音：关</button>
    </div>
  </div>
  <p class="problem">${board?.problem ?? escapeHtml(script.meta.problemText)}</p>
</div>

<div class="card">
  ${board?.scene ?? `<div class="scene-wrap"><svg id="scene" role="img" aria-label="${escapeHtml(script.meta.title)}"></svg></div>`}
  <div class="drag-hint" id="dragHint" style="display:none"></div>
  <div class="chips">
    ${buildChipsHtml(script.figures)}
  </div>
</div>

<div class="card">
  <div id="narrative"></div>
  <div id="conclusion"></div>
  <div class="controls">
    ${buildSlidersHtml(script)}
  </div>
  <div class="btns">
    <button id="primary">开始 →</button>
    <button id="reset">重来</button>
  </div>
</div>

<script>
"use strict";
window.__LEARNA_SCENE__ = ${embedJson(script)};
</script>
<script>
${ENGINE_JS}
</script>
<script>
${board ? FRACTION_PLUGIN_JS : pickPluginJs(script.meta.model)}
</script>
<script>
${BOOTSTRAP_JS}
</script>
</body>
</html>
`
  return markup
}

/**
 * 引擎运行时（内嵌 JS，ES5 风格、无模板串、无外部请求）。
 * 职责：figures/vars 的权威模型（与 scene-simulator 同一套命令语义）、
 * TTS 桥接、声音与自动讲解按钮、分幕推进、滑杆接线、chips 同步、高度上报。
 */
const ENGINE_JS = String.raw`
"use strict";
var SCENE = window.__LEARNA_SCENE__;
var PLUGIN = null;
var engine = {
  stage: -1,
  soundOn: false,
  autoPlaying: false,
  autoTimer: null,
  figures: {},
  vars: {},
  hidden: {},
  paramValues: {},
  assertWarnings: []
};
(function initModel() {
  var i;
  for (i = 0; i < SCENE.figures.length; i++) { engine.figures[SCENE.figures[i].id] = JSON.parse(JSON.stringify(SCENE.figures[i])); }
  for (var key in SCENE.params) { if (SCENE.params.hasOwnProperty(key)) { engine.paramValues[key] = SCENE.params[key]; } }
})();

/* ---------- TTS（拍板 #2）：RN 内走 learna-tts 协议，浏览器 speechSynthesis 兜底；RN 内不开兜底防双读 ---------- */
function ttsSend(message) {
  if (window.ReactNativeWebView) { window.ReactNativeWebView.postMessage(JSON.stringify(message)); }
}
function stopSpeaking() {
  ttsSend({ type: "learna-tts", action: "stop" });
  if (window.speechSynthesis) { window.speechSynthesis.cancel(); }
}
function speakDirect(text) {
  if (!engine.soundOn || !text) { return; }
  if (window.ReactNativeWebView) {
    ttsSend({ type: "learna-tts", action: "speak", text: text });
  } else if (window.speechSynthesis) {
    window.speechSynthesis.cancel();
    var utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "zh-CN";
    window.speechSynthesis.speak(utterance);
  }
}
function estimateMs(text) { return Math.max(900, text.length * 230 + 600); }
function waitSpeak(text) {
  return new Promise(function (resolve) {
    var done = false;
    function finish() { if (!done) { done = true; resolve(); } }
    if (engine.soundOn && !window.ReactNativeWebView && window.speechSynthesis) {
      window.speechSynthesis.cancel();
      var utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = "zh-CN";
      utterance.onend = finish;
      utterance.onerror = finish;
      window.speechSynthesis.speak(utterance);
      /* 兜底：onend 偶发不触发时按估算时长强制推进 */
      engine.autoTimer = setTimeout(finish, estimateMs(text) + 1500);
    } else {
      engine.autoTimer = setTimeout(finish, estimateMs(text));
    }
  });
}

/* ---------- 引擎模型：与 scene-simulator 同一套命令语义 ---------- */
function applyCommand(command) {
  var figure;
  if (command.op === "setVar") { engine.vars[command.name] = command.value; return; }
  figure = engine.figures[command.target];
  if (!figure) { return; }
  if (command.op === "show") { delete engine.hidden[command.target]; }
  else if (command.op === "hide") { engine.hidden[command.target] = true; }
  else if (command.op === "movePoint" && figure.kind === "point") { figure.x = command.x; figure.y = command.y; }
  else if (command.op === "setProp") { figure[command.prop] = command.value; }
  syncChip(figure);
}
function syncChip(figure) {
  if (figure.kind !== "counter") { return; }
  setChipValue(figure.id, String(figure.value));
}
function setChipValue(id, text) {
  var el = document.getElementById("chipb-" + id);
  if (el) { el.textContent = text; }
}
function setChipClass(id, cls) {
  var el = document.getElementById("chip-" + id);
  if (el) { el.className = "chip" + (cls ? " " + cls : ""); }
}

/* 播放期断言安全网：语义与 math-kernels.evaluateAssertion 一致（1e-9 容差） */
function checkStageAsserts(stageIndex) {
  var stage = SCENE.stages[stageIndex];
  var failures = [];
  var i, j, assertion, actual, expected;
  function resolve(expr) {
    if (expr.kind === "const") { return expr.value; }
    if (expr.kind === "param") { return engine.paramValues[expr.name]; }
    return engine.vars[expr.name];
  }
  for (i = 0; i < (stage.asserts || []).length; i++) {
    assertion = stage.asserts[i];
    if (assertion.kind === "integer") {
      actual = resolve(assertion.actual);
      if (actual === undefined || actual % 1 !== 0) { failures.push(assertion.label); }
    } else {
      actual = resolve(assertion.actual);
      expected = assertion.kind === "equals" ? resolve(assertion.expected) : null;
      if (actual === undefined) { failures.push(assertion.label); }
      else if (assertion.kind === "equals" && (expected === undefined || Math.abs(actual - expected) > 1e-9)) { failures.push(assertion.label); }
      else if (assertion.kind === "inRange" && (actual < assertion.min || actual > assertion.max)) { failures.push(assertion.label); }
    }
  }
  return failures;
}
function warnAssertFailures(failures) {
  var box = document.getElementById("assertWarn");
  if (!box) {
    box = document.createElement("div");
    box.id = "assertWarn";
    box.className = "chip bad";
    box.style.marginTop = "10px";
    document.getElementById("narrative").parentNode.insertBefore(box, document.getElementById("narrative"));
  }
  box.textContent = "⚠️ 这一步检查没通过： " + failures.join("；");
  box.style.display = "";
}

/* ---------- ctx：给插件的唯一接口 ---------- */
var ctx = {
  scene: document.getElementById("scene"),
  params: engine.paramValues,
  setNarrative: function (html) { document.getElementById("narrative").innerHTML = html; },
  showConclusion: function (html) {
    var box = document.getElementById("conclusion");
    if (html) { box.innerHTML = html; box.classList.add("show"); } else { box.classList.remove("show"); }
  },
  setPrimary: function (label, disabled) {
    var button = document.getElementById("primary");
    button.textContent = label;
    button.disabled = !!disabled;
  },
  setChipValue: setChipValue,
  setChipClass: setChipClass,
  showChip: function (id, on) {
    var el = document.getElementById("chip-" + id);
    if (el) { el.style.display = on ? "" : "none"; }
  },
  showDragHint: function (text) {
    var el = document.getElementById("dragHint");
    if (!el) { return; }
    if (text) { el.textContent = text; el.style.display = ""; } else { el.style.display = "none"; }
  },
  setSliderLabel: function (param, label) {
    var el = document.getElementById("sliderlabel-" + param);
    if (el) { el.textContent = label; }
  },
  setSliderBounds: function (param, min, max) {
    var input = document.getElementById("slider-" + param);
    if (!input) { return; }
    input.min = String(min); input.max = String(max);
    var value = Math.max(min, Math.min(max, engine.paramValues[param]));
    if (engine.paramValues[param] !== value) { engine.paramValues[param] = value; }
    input.value = String(value);
    var out = document.getElementById("sliderout-" + param);
    if (out) { out.textContent = String(value); }
  },
  speakDirect: speakDirect,
  waitSpeak: waitSpeak,
  isAuto: function () { return engine.autoPlaying; },
  cancelled: function () { return !engine.autoPlaying; },
  stopAuto: stopAuto,
  sleep: function (ms) { return new Promise(function (resolve) { engine.autoTimer = setTimeout(resolve, ms); }); },
  gotoStage: function (index) { gotoStage(index, engine.autoPlaying); },
  /* 引擎模型只读口：通用插件据此渲染；改值仍须走 gotoStage 的命令层 */
  getFigures: function () { return engine.figures; },
  /* 状态变量只读口：通用道的插件据此读每块的方向 */
  getVars: function () { return engine.vars; },
  isHidden: function (id) { return !!engine.hidden[id]; },
  setViewBox: function (width, height) {
    ctx.scene.setAttribute("viewBox", "0 0 " + width + " " + height);
    ctx.scene.setAttribute("height", height);
  }
};

/* ---------- 分幕推进 ---------- */
function gotoStage(index, auto) {
  var stage = SCENE.stages[index];
  var failures, i;
  engine.stage = index;
  for (i = 0; i < (stage.commands || []).length; i++) { applyCommand(stage.commands[i]); }
  failures = checkStageAsserts(index);
  if (failures.length > 0) {
    /* 画错图即停（拍板 #7 的红线在播放期的落点）：亮警告、停自动讲解 */
    warnAssertFailures(failures);
    if (engine.autoPlaying) { stopAuto(); }
  }
  var beat = makeBeat(auto, stage);
  var entered = PLUGIN.enterStage(index, beat);
  if (!auto && engine.soundOn) { speakDirect(stage.narration); }
  /* 自动模式下插件 promise 含「讲完本幕」的完整节拍，runAuto 等它再进下一幕 */
  return entered && typeof entered.then === "function" ? entered : Promise.resolve();
}
function makeBeat(auto, stage) {
  return {
    narration: stage.narration,
    isAuto: function () { return auto && engine.autoPlaying; },
    cancelled: function () { return auto && !engine.autoPlaying; },
    speakAndWait: waitSpeak,
    sleep: ctx.sleep
  };
}

/* ---------- 自动讲解 ---------- */
var autoBtn = document.getElementById("autoBtn");
function stopAuto() {
  engine.autoPlaying = false;
  if (engine.autoTimer) { clearTimeout(engine.autoTimer); }
  stopSpeaking();
  if (PLUGIN && PLUGIN.onAutoStop) { PLUGIN.onAutoStop(); }
  autoBtn.textContent = "▶ 自动讲解";
}
function startAuto() {
  if (engine.autoPlaying) { stopAuto(); return; }
  engine.autoPlaying = true;
  autoBtn.textContent = "⏸ 停止讲解";
  /* 自动讲解是显式手势：顺手开声（同时满足 iOS 音频手势要求）；再点一次即停 */
  if (!engine.soundOn) { engine.soundOn = true; document.getElementById("soundBtn").textContent = "🔊 声音：开"; }
  if (!window.ReactNativeWebView && window.speechSynthesis) {
    /* iOS Safari 需在用户手势内首次触发语音；空文本零音量解锁后续程序化朗读 */
    var unlock = new SpeechSynthesisUtterance(" ");
    unlock.volume = 0;
    window.speechSynthesis.speak(unlock);
  }
  runAuto();
}
async function runAuto() {
  var i;
  await ctx.sleep(400);
  for (i = 0; i < SCENE.stages.length; i++) {
    if (!engine.autoPlaying) { return; }
    var entered = gotoStage(i, true);
    await entered;
    if (!engine.autoPlaying) { return; }
  }
  if (engine.autoPlaying) { stopAuto(); }
}
autoBtn.addEventListener("click", function () {
  if (engine.autoPlaying) { stopAuto(); return; }
  startAuto();
});

/* ---------- 声音开关 ---------- */
document.getElementById("soundBtn").addEventListener("click", function () {
  engine.soundOn = !engine.soundOn;
  document.getElementById("soundBtn").textContent = engine.soundOn ? "🔊 声音：开" : "🔇 声音：关";
  if (engine.soundOn) {
    var stage = SCENE.stages[engine.stage];
    if (stage) { speakDirect(stage.narration); }
  } else {
    stopAuto();
    stopSpeaking();
  }
});

/* ---------- 主按钮与重来 ---------- */
document.getElementById("primary").addEventListener("click", function () {
  if (engine.autoPlaying) { stopAuto(); return; } /* 手动介入优先，打断自动讲解 */
  var wantsAdvance = PLUGIN.onPrimary ? PLUGIN.onPrimary() : true;
  if (wantsAdvance && engine.stage < SCENE.stages.length - 1) { gotoStage(engine.stage + 1, false); }
});
document.getElementById("reset").addEventListener("click", function () {
  stopAuto();
  PLUGIN.reset();
});

/* ---------- 滑杆（手动介入即打断自动讲解） ---------- */
(function wireSliders() {
  var rows = document.querySelectorAll(".slider-row");
  var i, param, input;
  for (i = 0; i < rows.length; i++) {
    param = rows[i].getAttribute("data-param");
    input = document.getElementById("slider-" + param);
    if (!input) { continue; }
    input.setAttribute("data-param", param);
    input.addEventListener("input", function () {
      stopAuto();
      var name = this.getAttribute("data-param");
      var value = Number(this.value);
      engine.paramValues[name] = value;
      var out = document.getElementById("sliderout-" + name);
      if (out) { out.textContent = String(value); }
      if (PLUGIN.onParamChange) { PLUGIN.onParamChange(name, value); }
    });
  }
})();

/* ---------- WebView 高度上报（浏览器里 no-op） ---------- */
if (window.ResizeObserver) {
  new ResizeObserver(function () {
    if (window.ReactNativeWebView) {
      window.ReactNativeWebView.postMessage(String(Math.ceil(document.body.getBoundingClientRect().height)));
    }
  }).observe(document.body);
}
`

/** 启动段：插件挂载 → 参数标签 → 进第 0 幕。 */
const BOOTSTRAP_JS = String.raw`
"use strict";
PLUGIN = window.__LEARNA_PLUGIN__;
if (PLUGIN.paramLabels) {
  for (var key in PLUGIN.paramLabels) { if (PLUGIN.paramLabels.hasOwnProperty(key)) { ctx.setSliderLabel(key, PLUGIN.paramLabels[key]); } }
}
if (PLUGIN.build) { PLUGIN.build(ctx); }
gotoStage(0, false);
`
