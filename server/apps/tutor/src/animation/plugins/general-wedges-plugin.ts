/**
 * 分块重排插件（S18 通用道，general-wedges 模型）：把脚本里的「数学镜像」画成能动的扇形块。
 *
 * 每块在脚本里是一个点（尖端），转角在状态里。画面同样分两层：外层平移、内层绕尖端旋转，走 CSS 过渡，
 * 所以「从圆里散开、交错排成条带」是连续的动作。圆的外边保留为弧，不会被画成直线。
 * 插件不做任何计算：形状由参数里的半径和份数决定，位置全看引擎维护的模型。
 */
export const GENERAL_WEDGES_PLUGIN_JS = String.raw`
/* plugin: general-wedges */
"use strict";
(function () {
  var svg = null;
  var TRANSITION = "transform 1.5s ease-in-out, opacity 0.45s ease-in-out";
  var ids = [];

  function param(name) { return Number(SCENE.params[name]); }
  function vars() { return ctx.getVars ? ctx.getVars() : {}; }

  /* 第几级份数：按 id 的首字母对应（a 是第一级，b 是第二级） */
  function levelOf(id) { return id.charCodeAt(0) - 97; }

  /* 一块的轮廓：尖端在原点，外边在上；圆保留弧，多边形是直线 */
  function pathOf(id) {
    var count = param("n_" + levelOf(id));
    var radius = param("radiusPx");
    var halfChord = radius * Math.sin(Math.PI / count);
    var rise = radius * Math.cos(Math.PI / count);
    var outer = param("arc") === 1
      ? "A " + radius + " " + radius + " 0 0 0 " + (-halfChord) + " " + (-rise)
      : "L " + (-halfChord) + " " + (-rise);
    return "M 0 0 L " + halfChord + " " + (-rise) + " " + outer + " Z";
  }

  function pieceMarkup(id, index) {
    return '<g id="fig-' + id + '" style="transition:' + TRANSITION + '">' +
      '<g id="spin-' + id + '" style="transition:' + TRANSITION + '">' +
      '<path d="' + pathOf(id) + '" fill="' + (index % 2 ? "#E8B04A" : "#2F9E8F") + '" stroke="#243B4A" stroke-width="2" stroke-linejoin="round"/></g></g>';
  }

  function sync() {
    var figures = ctx.getFigures();
    var state = vars();
    for (var i = 0; i < ids.length; i++) {
      var id = ids[i];
      var figure = figures[id];
      var el = document.getElementById("fig-" + id);
      var spin = document.getElementById("spin-" + id);
      if (!figure || !el || !spin) { continue; }
      var hidden = ctx.isHidden(id);
      el.style.opacity = hidden ? "0" : "1";
      el.style.pointerEvents = hidden ? "none" : "auto";
      el.style.transform = "translate(" + figure.x + "px," + figure.y + "px)";
      spin.style.transform = "rotate(" + (state["deg_" + id] || 0) + "deg)";
    }
  }

  function escape(text) {
    return String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  window.__LEARNA_PLUGIN__ = {
    paramLabels: {},
    build: function () {
      svg = ctx.scene;
      ids = [];
      for (var i = 0; i < SCENE.figures.length; i++) { ids.push(SCENE.figures[i].id); }
      ctx.setViewBox(param("canvasWidth"), param("canvasHeight"));
      var parts = [];
      for (var j = 0; j < ids.length; j++) { parts.push(pieceMarkup(ids[j], j)); }
      svg.innerHTML = parts.join("");
      sync();
    },
    enterStage: function (stageIndex, beat) {
      sync();
      ctx.setNarrative(escape(beat.narration));
      ctx.setPrimary(stageIndex < SCENE.stages.length - 1 ? "下一步 →" : "已讲完", stageIndex >= SCENE.stages.length - 1);
      if (!beat.isAuto()) { return null; }
      /* 讲完再留一小会儿，让散开和重排做完再进下一幕 */
      return beat.speakAndWait(beat.narration).then(function () { return beat.sleep(1100); });
    },
    onPrimary: function () { return true; },
    reset: function () { ctx.gotoStage(0); }
  };
})();
`
