/**
 * 剪拼插件（S18 通用道，general-pieces 模型）：把脚本里的「数学镜像」画成能动的纸片。
 *
 * 每块纸在脚本里是一个点（中心），宽高在参数里、方向在状态里。画面用两层分组：
 * 外层平移、内层绕自身中心旋转，都走 CSS 过渡，所以「移过去、转个直角」是一段连续的动作。
 * 插件不参与任何计算：画什么样全看引擎按脚本命令维护的模型。
 */
export const GENERAL_PIECES_PLUGIN_JS = String.raw`
/* plugin: general-pieces */
"use strict";
(function () {
  var svg = null;
  var TRANSITION = "transform 1.3s ease-in-out, opacity 0.45s ease-in-out";
  var COLORS = ["#2F9E8F", "#E39A3B", "#7A5FB5", "#4F9D4A", "#C8584F", "#3F86C5"];
  var ids = [];

  function param(name) { return Number(SCENE.params[name]); }
  function vars() { return ctx.getVars ? ctx.getVars() : {}; }
  function pieceIds() {
    /* 除整张原纸 p 以外，凡是带有 w_ 尺寸参数的都是剪出来的块 */
    var found = [];
    for (var key in SCENE.params) {
      if (SCENE.params.hasOwnProperty(key) && key.indexOf("w_") === 0 && key !== "w_p") { found.push(key.slice(2)); }
    }
    return found;
  }

  function pieceMarkup(id, index) {
    var width = param("w_" + id), height = param("h_" + id);
    var fill = id === "p" ? "#9DB4C0" : COLORS[index % COLORS.length];
    return '<g id="fig-' + id + '" style="transition:' + TRANSITION + '">' +
      '<g id="spin-' + id + '" style="transition:' + TRANSITION + '">' +
      '<rect x="' + (-width / 2) + '" y="' + (-height / 2) + '" width="' + width + '" height="' + height +
      '" rx="3" fill="' + fill + '" stroke="#243B4A" stroke-width="2"/></g></g>';
  }

  function targetMarkup() {
    /* 目标长方形由四条虚线段围成，取它们的坐标画一个虚线框 */
    var figures = ctx.getFigures();
    var top = figures.targetTop, bottom = figures.targetBottom, left = figures.targetLeft, right = figures.targetRight;
    if (!top || !bottom || !left || !right) { return ""; }
    return '<rect class="target" x="' + Math.min(left.x1, right.x1) + '" y="' + Math.min(top.y1, bottom.y1) + '" width="' +
      Math.abs(right.x1 - left.x1) + '" height="' + Math.abs(bottom.y1 - top.y1) + '" fill="none" stroke="#243B4A" stroke-width="2" stroke-dasharray="8 6"/>';
  }

  /* 把引擎模型里的当前位置、方向、显隐抄到画面上 */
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
      spin.style.transform = "rotate(" + (state["turned_" + id] === 1 ? 90 : 0) + "deg)";
    }
  }

  function escape(text) {
    return String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  window.__LEARNA_PLUGIN__ = {
    paramLabels: {},
    build: function () {
      svg = ctx.scene;
      ids = ["p"].concat(pieceIds());
      ctx.setViewBox(param("canvasWidth"), param("canvasHeight"));
      var parts = [targetMarkup()];
      for (var i = 0; i < ids.length; i++) { parts.push(pieceMarkup(ids[i], i)); }
      svg.innerHTML = parts.join("");
      sync();
    },
    enterStage: function (stageIndex, beat) {
      sync();
      ctx.setNarrative(escape(beat.narration));
      ctx.setPrimary(stageIndex < SCENE.stages.length - 1 ? "下一步 →" : "已讲完", stageIndex >= SCENE.stages.length - 1);
      if (!beat.isAuto()) { return null; }
      /* 讲完再留一小会儿，让移动和转动做完再进下一幕 */
      return beat.speakAndWait(beat.narration).then(function () { return beat.sleep(900); });
    },
    onPrimary: function () { return true; },
    reset: function () { ctx.gotoStage(0); }
  };
})();
`
