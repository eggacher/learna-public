/**
 * 通用场景插件（S18）：给非模板模型（auto 道）渲染脚本 figures 词汇表。
 *
 * 题型模板插件画富视觉（鸡/兔、帐篷），auto 道没有手写插件时落这里：
 * 点/线段/标签按 figures 渲染、拖拽域按 interactions 生效、每幕读讲解词。
 * 富视觉是体验加分项，通用词汇表保证任何脚本都「能看、能动、能听」。
 */
export const GENERIC_PLUGIN_JS = String.raw`
"use strict";
(function () {
  var svg = null;
  var dragId = null;
  var pointerId = null;

  function figureById(id) {
    var figures = ctx.getFigures();
    return figures[id] || null;
  }

  function visible(figure) { return !ctx.isHidden(figure.id); }

  function viewBoxOf() {
    var figures = ctx.getFigures();
    var minX = 0, minY = 0, maxX = 400, maxY = 300;
    var key;
    for (key in figures) {
      if (!figures.hasOwnProperty(key)) { continue; }
      var figure = figures[key];
      if (figure.kind === "point") {
        maxX = Math.max(maxX, figure.x + 30); maxY = Math.max(maxY, figure.y + 26);
        minX = Math.min(minX, figure.x - 30); minY = Math.min(minY, figure.y - 26);
      } else if (figure.kind === "segment" || figure.kind === "label") {
        var xs = figure.x2 !== undefined ? [figure.x1, figure.x2] : [figure.x];
        var ys = figure.y2 !== undefined ? [figure.y1, figure.y2] : [figure.y];
        maxX = Math.max(maxX, Math.max.apply(null, xs) + 16); maxY = Math.max(maxY, Math.max.apply(null, ys) + 16);
      }
    }
    return { width: Math.max(maxX - minX, 320), height: Math.max(maxY - minY, 240), minX: minX, minY: minY };
  }

  function render() {
    var figures = ctx.getFigures();
    var box = viewBoxOf();
    ctx.setViewBox(box.width, box.height);
    var parts = ['<g transform="translate(' + (-box.minX) + ',' + (-box.minY) + ')">'];
    var key;
    for (key in figures) {
      if (!figures.hasOwnProperty(key)) { continue; }
      var figure = figures[key];
      if (figure.kind === "counter") { continue; } /* 计数对象只出现在 chips */
      var opacity = visible(figure) ? 1 : 0;
      if (figure.kind === "segment") {
        parts.push('<line id="fig-' + figure.id + '" x1="' + figure.x1 + '" y1="' + figure.y1 +
          '" x2="' + figure.x2 + '" y2="' + figure.y2 + '" stroke="' + (figure.dashed ? "#D98A2B" : "#2B62D9") +
          '" stroke-width="2.4"' + (figure.dashed ? ' stroke-dasharray="7 6"' : '') +
          ' stroke-linecap="round" opacity="' + opacity + '"/>');
      } else if (figure.kind === "point") {
        parts.push('<g id="fig-' + figure.id + '" opacity="' + opacity + '">' +
          '<circle cx="' + figure.x + '" cy="' + figure.y + '" r="8" fill="#FFFFFF" stroke="#2B62D9" stroke-width="2.4"/>' +
          '<text x="' + figure.x + '" y="' + (figure.y + 22) + '" text-anchor="middle" font-size="12" fill="#3C4350">' +
          figure.label + '</text></g>');
      } else if (figure.kind === "label") {
        var labelFontSize = SCENE.meta.model === 'fraction-telescope' ? 18 : 13;
        parts.push('<text id="fig-' + figure.id + '" x="' + figure.x + '" y="' + figure.y +
          '" text-anchor="middle" font-size="' + labelFontSize + '" fill="#4A505C" opacity="' + opacity + '">' + figure.text + '</text>');
      }
    }
    parts.push('</g>');
    svg.innerHTML = parts.join("");
  }

  function dragTargets() {
    var i, entry, figure;
    var targets = {};
    for (i = 0; i < SCENE.interactions.length; i++) {
      entry = SCENE.interactions[i];
      if (entry.type !== "drag") { continue; }
      figure = figureById(entry.target);
      if (figure && figure.kind === "point") { targets[entry.target] = entry.constraint; }
    }
    return targets;
  }

  function clampToConstraint(constraint, x, y) {
    if (constraint.kind === "segment") {
      var lo = Math.min(constraint.fromX, constraint.toX);
      var hi = Math.max(constraint.fromX, constraint.toX);
      return { x: Math.max(lo, Math.min(hi, x)), y: constraint.fromY };
    }
    if (constraint.kind === "rect") {
      return {
        x: Math.max(constraint.minX, Math.min(constraint.maxX, x)),
        y: Math.max(constraint.minY, Math.min(constraint.maxY, y))
      };
    }
    return { x: x, y: y };
  }

  function svgPoint(event) {
    var rect = svg.getBoundingClientRect();
    var box = viewBoxOf();
    return {
      x: (event.clientX - rect.left) * (box.width / rect.width) + box.minX,
      y: (event.clientY - rect.top) * (box.height / rect.height) + box.minY
    };
  }

  function nearestDraggable(x, y) {
    var figures = ctx.getFigures();
    var targets = dragTargets();
    var best = null, bestDist = 30;
    var key;
    for (key in targets) {
      if (!targets.hasOwnProperty(key)) { continue; }
      var figure = figures[key];
      var dist = Math.sqrt(Math.pow(figure.x - x, 2) + Math.pow(figure.y - y, 2));
      if (dist < bestDist) { best = key; bestDist = dist; }
    }
    return best;
  }

  function wireDrag() {
    svg.addEventListener("pointerdown", function (event) {
      var point = svgPoint(event);
      dragId = nearestDraggable(point.x, point.y);
      if (dragId) { pointerId = event.pointerId; event.preventDefault(); }
    });
    svg.addEventListener("pointermove", function (event) {
      if (!dragId || event.pointerId !== pointerId) { return; }
      var point = svgPoint(event);
      var next = clampToConstraint(dragTargets()[dragId], point.x, point.y);
      var figure = figureById(dragId);
      figure.x = next.x; figure.y = next.y;
      render();
      event.preventDefault();
    });
    function release() { dragId = null; pointerId = null; }
    svg.addEventListener("pointerup", release);
    svg.addEventListener("pointercancel", release);
  }

  window.__LEARNA_PLUGIN__ = {
    paramLabels: {},
    build: function () {
      svg = ctx.scene;
      wireDrag();
      render();
    },
    enterStage: function (stageIndex, beat) {
      render();
      /* 讲解来自模型，作为纯文本插入 HTML 前必须转义。 */
      var narrative = String(beat.narration).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
      ctx.setNarrative(narrative);
      ctx.setPrimary(stageIndex < SCENE.stages.length - 1 ? '下一步 →' : '已讲完', stageIndex >= SCENE.stages.length - 1);
      if (beat.isAuto()) { return beat.speakAndWait(beat.narration); }
      return null;
    },
    onPrimary: function () { return true; },
    reset: function () { ctx.gotoStage(0); }
  };
})();
`
