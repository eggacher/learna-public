/**
 * 将军饮马富视觉插件（S18）：打样的对称法场景移植到引擎插件接口。
 *
 * 河、帐篷、P* 呼吸圈、吸附补间（唯一允许的 rAF）都按打样保留；
 * A/B/P 内部状态由插件持有（拖拽自由度高），数学量一律现算，
 * 与算核同式的权威校验在 scene-simulator，这里只管画和说。
 */
export const GENERAL_HORSE_PLUGIN_JS = String.raw`
"use strict";
(function () {
  var CANVAS_W = 400, CANVAS_H = 380;
  var riverY = 210;
  var A = { x: 0, y: 0 }, B = { x: 0, y: 0 }, P = { x: 0, y: 0 };
  var stage = 0;
  var snapId = null;
  var wiggleId = null;
  var svg = null;

  function reflectA() { return { x: A.x, y: 2 * riverY - A.y }; }
  function dist(s, t) {
    var dx = s.x - t.x, dy = s.y - t.y;
    return Math.sqrt(dx * dx + dy * dy);
  }
  function pathNow() { return dist(A, P) + dist(P, B); }
  function pathMin() { return dist(reflectA(), B); }
  function optimalP() {
    var ap = reflectA();
    var t = (riverY - ap.y) / (B.y - ap.y);
    return { x: ap.x + t * (B.x - ap.x), y: riverY };
  }
  function clamp(value, low, high) { return Math.max(low, Math.min(high, value)); }

  /* ---------- SVG 场景（打样同款） ---------- */
  function buildScene() {
    var html = "";
    html += '<rect x="0" y="' + (riverY - 9) + '" width="400" height="18" fill="#C9E4F8"/>';
    html += '<line x1="0" y1="' + (riverY - 9) + '" x2="400" y2="' + (riverY - 9) + '" stroke="#8FC2E8" stroke-width="1.5"/>';
    html += '<line x1="0" y1="' + (riverY + 9) + '" x2="400" y2="' + (riverY + 9) + '" stroke="#8FC2E8" stroke-width="1.5"/>';
    var waves = "";
    var wx;
    for (wx = 14; wx < 390; wx += 34) {
      waves += "M " + wx + " " + (riverY + 3) + " q 8 -4 16 0 q 8 4 16 0 ";
    }
    html += '<path d="' + waves + '" fill="none" stroke="#9FCDEE" stroke-width="1.6" stroke-linecap="round"/>';
    html += '<text x="368" y="' + (riverY + 4) + '" font-size="13" fill="#4A7EA6">河</text>';
    html += '<line id="segAP" stroke="#2B62D9" stroke-width="2.6" stroke-linecap="round"/>';
    html += '<line id="segPB" stroke="#2B62D9" stroke-width="2.6" stroke-linecap="round"/>';
    html += '<line id="segA1P" stroke="#7A5CD6" stroke-width="2.2" stroke-dasharray="6 5" visibility="hidden"/>';
    html += '<line id="segA1B" stroke="#D9541B" stroke-width="2.2" stroke-dasharray="7 5" visibility="hidden"/>';
    html += '<g id="gA1" visibility="hidden">' +
      '<circle id="a1Dot" r="7" fill="#FFFFFF" stroke="#7A5CD6" stroke-width="2.4" stroke-dasharray="4 3"/>' +
      '<text id="a1Label" font-size="13" fill="#7A5CD6" text-anchor="middle">A′（A 的对称点）</text></g>';
    html += '<g id="gPStar" visibility="hidden">' +
      '<circle class="pulse" id="pStarPulse" r="9" fill="none" stroke="#E8730C" stroke-width="2"/>' +
      '<path id="pStarShape" fill="#E8730C" stroke="#C95E07" stroke-width="1"/>' +
      '<text id="pStarLabel" font-size="13" fill="#C95E07" text-anchor="middle">P*（最佳饮水点）</text></g>';
    html += '<g id="gA">' +
      '<polygon points="0,-16 -15,4 15,4" fill="#4A78E8"/>' +
      '<polygon points="0,-6 -5,4 5,4" fill="#DCE7FB"/>' +
      '<line x1="0" y1="-16" x2="0" y2="-22" stroke="#2C4E9E" stroke-width="1.6"/>' +
      '<path d="M 0 -22 L 9 -19.5 L 0 -17 Z" fill="#E05252"/>' +
      '<text id="aLabel" font-size="14" fill="#2C4E9E" text-anchor="middle" font-weight="600">军营 A</text></g>';
    html += '<g id="gB">' +
      '<polygon points="0,-16 -15,4 15,4" fill="#2E8B4F"/>' +
      '<polygon points="0,-6 -5,4 5,4" fill="#DFF2E6"/>' +
      '<text id="bLabel" font-size="14" fill="#20623A" text-anchor="middle" font-weight="600">帐营 B</text></g>';
    html += '<g id="gP"><circle r="16" fill="transparent"/>' +
      '<circle r="8" fill="#FFFFFF" stroke="#2B62D9" stroke-width="2.6"/>' +
      '<text id="pLabel" font-size="13" fill="#2B62D9" text-anchor="middle">饮水点 P</text></g>';
    svg.innerHTML = html;
    /* P* 呼吸圈样式：引擎 CSS 没带模板专属动画，这里补 */
    var style = document.createElement("style");
    style.textContent = "@keyframes horsePulse { 0% { transform: scale(1); opacity: .8; } 70% { transform: scale(2.2); opacity: 0; } 100% { transform: scale(2.2); opacity: 0; } }" +
      " .pulse { transform-box: fill-box; transform-origin: center; animation: horsePulse 1.6s ease-out infinite; }";
    document.head.appendChild(style);
  }

  function setLine(id, s, t) {
    var el = document.getElementById(id);
    el.setAttribute("x1", s.x.toFixed(1)); el.setAttribute("y1", s.y.toFixed(1));
    el.setAttribute("x2", t.x.toFixed(1)); el.setAttribute("y2", t.y.toFixed(1));
  }
  function show(id, visible) {
    document.getElementById(id).setAttribute("visibility", visible ? "visible" : "hidden");
  }

  function syncChips() {
    var total = pathNow(), min = pathMin(), delta = total - min;
    ctx.setChipValue("pathNow", String(Math.round(total)));
    var showMin = stage >= 2;
    ctx.showChip("pathMin", showMin);
    ctx.showChip("pathDelta", showMin);
    if (showMin) {
      ctx.setChipValue("pathMin", String(Math.round(min)));
      ctx.setChipValue("pathDelta", delta < 0.8 ? "0" : delta.toFixed(1));
      ctx.setChipClass("pathDelta", delta < 0.8 ? "ok" : "");
    } else {
      ctx.setChipClass("pathDelta", "");
    }
  }

  function render() {
    var a1 = reflectA();
    var useMirror = stage >= 1;
    var showOpt = stage >= 2;
    setLine("segAP", A, P);
    setLine("segPB", P, B);
    document.getElementById("segAP").setAttribute("stroke-dasharray", useMirror ? "6 5" : "none");
    document.getElementById("segAP").setAttribute("stroke", useMirror ? "#7A5CD6" : "#2B62D9");
    show("segA1P", useMirror);
    if (useMirror) { setLine("segA1P", a1, P); }
    show("segA1B", showOpt);
    if (showOpt) { setLine("segA1B", a1, B); }
    show("gA1", useMirror);
    if (useMirror) {
      document.getElementById("a1Dot").setAttribute("cx", a1.x.toFixed(1));
      document.getElementById("a1Dot").setAttribute("cy", a1.y.toFixed(1));
      var a1Label = document.getElementById("a1Label");
      a1Label.setAttribute("x", a1.x.toFixed(1));
      a1Label.setAttribute("y", Math.min(a1.y + 18, 374).toFixed(1));
    }
    var gA = document.getElementById("gA");
    gA.setAttribute("transform", "translate(" + A.x + "," + A.y + ")");
    var aLabel = document.getElementById("aLabel");
    aLabel.setAttribute("x", "0"); aLabel.setAttribute("y", A.y < 92 ? "-26" : "20");
    var gB = document.getElementById("gB");
    gB.setAttribute("transform", "translate(" + B.x + "," + B.y + ")");
    var bLabel = document.getElementById("bLabel");
    bLabel.setAttribute("x", "0"); bLabel.setAttribute("y", B.y < 92 ? "-26" : "20");
    var gP = document.getElementById("gP");
    gP.setAttribute("transform", "translate(" + P.x + "," + P.y + ")");
    document.getElementById("pLabel").setAttribute("y", "26");
    show("gPStar", showOpt);
    if (showOpt) {
      var ps = optimalP();
      document.getElementById("pStarPulse").setAttribute("cx", ps.x.toFixed(1));
      document.getElementById("pStarPulse").setAttribute("cy", ps.y.toFixed(1));
      document.getElementById("pStarShape").setAttribute("transform", "translate(" + ps.x.toFixed(1) + "," + ps.y.toFixed(1) + ")");
      document.getElementById("pStarShape").setAttribute("points", "0,-9 2.6,-2.8 9,-2.8 3.8,1.6 5.6,8 0,4 -5.6,8 -3.8,1.6 -9,-2.8 -2.6,-2.8");
      var psLabel = document.getElementById("pStarLabel");
      psLabel.setAttribute("x", ps.x.toFixed(1));
      psLabel.setAttribute("y", (riverY + 44).toFixed(1));
    }
    syncChips();
  }

  function renderStage(index) {
    stage = index;
    ctx.showConclusion("");
    if (index === 0) {
      ctx.setNarrative("先随便拖一拖蓝色的<span class='formula'>饮水点 P</span>：P 往左，到 B 的路变长；往右，到 A 的路变长。中间藏着最短的点——怎么把它找出来？");
      ctx.setPrimary("关键一步：作对称点 →", false);
    } else if (index === 1) {
      ctx.setNarrative("关键一步：作 A 关于河的<span class='mirror'>对称点 A′</span>。河是对称轴，所以 <span class='mirror'>AP 这段路翻过来就是 A′P</span>——将军走的 A→P→B，其实等于从 A′ 出发走到 B。");
      ctx.setPrimary("两点之间，线段最短 →", false);
    } else if (index === 2) {
      ctx.setNarrative("既然 A→P→B 等价于 <span class='mirror'>A′→P→B</span>，那就连接 <span class='mirror'>A′</span> 和 B：<span class='formula'>两点之间线段最短</span>，这条红线与河的交点就是最佳饮水点 <span class='formula'>P*</span>。");
      ctx.setPrimary("把 P 移到 P* ✨", false);
    } else if (index === 3) {
      ctx.setNarrative("看，P 正在滑向 <span class='formula'>P*</span>……盯住上面的「总路程」读数，它一直在变小！");
      ctx.setPrimary("移动中…", true);
    } else {
      ctx.setNarrative("P 到了 <span class='formula'>P*</span>：总路程恰好等于线段 <span class='mirror'>A′B</span> 的长——这就是最短路线 ✓<br><span style='color:#5A6272'>口诀：<b>一作对称，二连线，三取交点</b>。拖动 A、B 换个位置，最优点永远跟着这条直线走。</span>");
      ctx.showConclusion("✅ <b>AP + PB 恰好等于 A′B，这就是最短路线。</b>");
      ctx.setPrimary("换个位置再试试", false);
    }
  }

  /* ---------- 吸附补间（唯一允许的 rAF） ---------- */
  function cancelSnap() {
    if (snapId !== null) { window.cancelAnimationFrame(snapId); snapId = null; }
  }
  function snapToOptimal() {
    renderStage(3);
    render();
    if (!ctx.isAuto()) { ctx.speakDirect(SCENE.stages[3].narration); }
    var target = optimalP();
    var startX = P.x, t0 = performance.now(), duration = 900;
    return new Promise(function (resolve) {
      function step(now) {
        var k = Math.min(1, (now - t0) / duration);
        var eased = 1 - Math.pow(1 - k, 3);
        P.x = startX + (target.x - startX) * eased;
        render();
        if (k < 1) {
          snapId = window.requestAnimationFrame(step);
        } else {
          snapId = null;
          /* 手动：整幕跳到第 4 幕（引擎会说第 4 幕讲解词）；自动：只做视觉，
             留给引擎 runAuto 循环推进，避免第 4 幕讲两遍 */
          if (ctx.isAuto()) { renderStage(4); render(); }
          else { ctx.gotoStage(4); }
          resolve();
        }
      }
      snapId = window.requestAnimationFrame(step);
    });
  }

  /* ---------- 开场 P 游动 ---------- */
  function startWiggle() {
    var t0 = performance.now();
    function step(now) {
      if (!ctx.isAuto()) { wiggleId = null; return; }
      P.x = 160 + 110 * Math.sin((now - t0) / 700);
      render();
      wiggleId = window.requestAnimationFrame(step);
    }
    wiggleId = window.requestAnimationFrame(step);
  }
  function stopWiggle() {
    if (wiggleId) { window.cancelAnimationFrame(wiggleId); wiggleId = null; }
    P.x = clamp(P.x, 25, 375);
    render();
  }

  /* ---------- 拖动（打断自动讲解） ---------- */
  var dragging = null;
  function toSvgPoint(evt) {
    var pt = svg.createSVGPoint();
    pt.x = evt.clientX; pt.y = evt.clientY;
    return pt.matrixTransform(svg.getScreenCTM().inverse());
  }
  function wireDrag() {
    svg.addEventListener("pointerdown", function (evt) {
      ctx.stopAuto();
      cancelSnap();
      var p = toSvgPoint(evt);
      var candidates = [
        { name: "P", pos: P }, { name: "A", pos: A }, { name: "B", pos: B }
      ];
      var best = null, bestDist = 30, i;
      for (i = 0; i < candidates.length; i++) {
        var d = dist(p, candidates[i].pos);
        if (d < bestDist) { best = candidates[i].name; bestDist = d; }
      }
      if (best) {
        dragging = best;
        svg.setPointerCapture(evt.pointerId);
        evt.preventDefault();
      }
    });
    svg.addEventListener("pointermove", function (evt) {
      if (!dragging) { return; }
      var p = toSvgPoint(evt);
      if (dragging === "A") {
        A.x = clamp(p.x, 25, 375);
        A.y = clamp(p.y, 48, 186);
      } else if (dragging === "B") {
        B.x = clamp(p.x, 25, 375);
        B.y = clamp(p.y, 36, 186);
      } else {
        P.x = clamp(p.x, 25, 375);
        P.y = riverY;
      }
      render();
      evt.preventDefault();
    });
    svg.addEventListener("pointerup", function () { dragging = null; });
    svg.addEventListener("pointercancel", function () { dragging = null; });
  }

  function resetPositions() {
    A = { x: 80, y: 84 }; B = { x: 315, y: 104 }; P = { x: 160, y: riverY };
  }

  window.__LEARNA_PLUGIN__ = {
    paramLabels: {},
    build: function () {
      svg = ctx.scene;
      ctx.setViewBox(CANVAS_W, CANVAS_H);
      resetPositions();
      buildScene();
      wireDrag();
      render();
    },
    enterStage: function (stageIndex, beat) {
      /* 第 3 幕的视觉由 snapToOptimal 统一负责（手动/自动都从它进），这里不再重复渲染 */
      if (stageIndex !== 3) { renderStage(stageIndex); render(); }
      if (!beat.isAuto()) { return null; }
      if (stageIndex === 0) {
        startWiggle();
        return beat.speakAndWait(beat.narration).then(function () {
          stopWiggle();
        });
      }
      if (stageIndex === 3) {
        /* 边吸附边讲：吸附 promise 与讲解并行，两者都完才算本幕完 */
        var moving = snapToOptimal();
        return beat.speakAndWait(beat.narration).then(function () {
          return moving;
        });
      }
      return beat.speakAndWait(beat.narration);
    },
    onPrimary: function () {
      if (stage === 2) { snapToOptimal(); return false; }
      if (stage === 4) { resetPositions(); ctx.gotoStage(0); return false; }
      /* 0→1→2 线性，交引擎推进 */
      return true;
    },
    reset: function () { resetPositions(); ctx.gotoStage(0); },
    onAutoStop: function () { cancelSnap(); stopWiggle(); }
  };
})();
`
