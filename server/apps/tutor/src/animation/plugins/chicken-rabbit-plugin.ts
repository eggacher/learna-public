/**
 * 鸡兔同笼富视觉插件（S18）：把打样 HTML 里的专属场景移植到引擎插件接口。
 *
 * 鸡/兔排队、脚计数、逐只换兔是这道题的灵魂，通用词汇表达不到；
 * 数学结论（假设值/差/兔数）全部取自 params 现算，与服务端算核同式，
 * 权威校验在 scene-simulator 断言，这里只管画和说。
 */
export const CHICKEN_RABBIT_PLUGIN_JS = String.raw`
"use strict";
(function () {
  var P = { heads: 0, legs: 0, assume: 0, deficit: 0, rabbits: 0, chickens: 0 };
  var state = { stage: 0, swapped: 0 };
  var STAGE_COUNT = 5;
  var PER_ROW = 5, CELL_W = 60, CELL_H = 74;
  var svg = null;

  function recomputePlan() {
    P.assume = P.heads * 2;
    P.deficit = P.legs - P.assume;
    P.rabbits = P.deficit / 2;
    P.chickens = P.heads - P.rabbits;
  }

  function syncParamChips() {
    ctx.setChipValue("headCount", String(P.heads));
    ctx.setChipValue("legTotal", "?");
    ctx.setChipValue("swapCount", "0");
    ctx.setChipClass("headCount", "");
    ctx.setChipClass("legTotal", "");
    ctx.setChipClass("swapCount", "");
  }

  /* ---------- SVG 场景：鸡/兔排队（打样同款画法） ---------- */
  function chickenShape(cx, cy) {
    return '<g transform="translate(' + cx + ',' + cy + ')">' +
      '<ellipse cx="0" cy="0" rx="17" ry="14" fill="#FFFFFF" stroke="#E8853D" stroke-width="2.2"/>' +
      '<circle cx="14" cy="-11" r="7.5" fill="#FFFFFF" stroke="#E8853D" stroke-width="2.2"/>' +
      '<polygon points="19,-14 27,-11 19,-8" fill="#E8B93D"/>' +
      '<circle cx="16" cy="-13" r="1.6" fill="#2B2F36"/>' +
      '<line x1="-7" y1="13" x2="-7" y2="20" stroke="#E8853D" stroke-width="2.2"/>' +
      '<line x1="7" y1="13" x2="7" y2="20" stroke="#E8853D" stroke-width="2.2"/></g>';
  }
  function rabbitShape(cx, cy) {
    return '<g transform="translate(' + cx + ',' + cy + ')">' +
      '<ellipse cx="0" cy="4" rx="17" ry="15" fill="#FFFFFF" stroke="#7A5CD6" stroke-width="2.2"/>' +
      '<circle cx="8" cy="-13" r="8" fill="#FFFFFF" stroke="#7A5CD6" stroke-width="2.2"/>' +
      '<line x1="5" y1="-19" x2="4" y2="-32" stroke="#7A5CD6" stroke-width="2.2" stroke-linecap="round"/>' +
      '<line x1="12" y1="-19" x2="13" y2="-32" stroke="#7A5CD6" stroke-width="2.2" stroke-linecap="round"/>' +
      '<circle cx="10" cy="-15" r="1.6" fill="#2B2F36"/>' +
      '<line x1="-6" y1="18" x2="-6" y2="25" stroke="#7A5CD6" stroke-width="2.2"/>' +
      '<line x1="7" y1="18" x2="7" y2="25" stroke="#7A5CD6" stroke-width="2.2"/></g>';
  }
  function rebuildScene() {
    recomputePlan();
    var cols = Math.min(PER_ROW, P.heads);
    var rows = Math.ceil(P.heads / PER_ROW);
    var width = cols * CELL_W + 30;
    var height = rows * CELL_H + 46;
    ctx.setViewBox(width, height);
    var parts = [];
    var i, col, row, cx, cy;
    for (i = 0; i < P.heads; i++) {
      col = i % PER_ROW; row = Math.floor(i / PER_ROW);
      cx = 22 + col * CELL_W + 6;
      cy = 26 + row * CELL_H;
      parts.push('<g id="animal-' + i + '">' + chickenShape(cx, cy) + '</g>');
    }
    svg.innerHTML = parts.join("");
    applySwaps();
  }
  function applySwaps() {
    var i;
    for (i = 0; i < P.heads; i++) {
      var animal = document.getElementById("animal-" + i);
      if (!animal) { continue; }
      var isRabbit = i >= P.heads - state.swapped; /* 从队尾换 */
      if (isRabbit) {
        var cx = 22 + (i % PER_ROW) * CELL_W + 6;
        var cy = 26 + Math.floor(i / PER_ROW) * CELL_H;
        animal.innerHTML = rabbitShape(cx, cy);
        animal.setAttribute("class", "swap-in");
      } else {
        animal.innerHTML = chickenShape(cx0(i), cy0(i));
        animal.setAttribute("class", "");
      }
    }
  }
  function cx0(i) { return 22 + (i % PER_ROW) * CELL_W + 6; }
  function cy0(i) { return 26 + Math.floor(i / PER_ROW) * CELL_H; }

  /* ---------- 各幕展示：富文本讲稿 + chips 状态 + 主按钮文案 ---------- */
  function syncLegsBounds() {
    ctx.setSliderBounds("legs", P.heads * 2, P.heads * 4);
  }
  function renderStage(index) {
    state.stage = index;
    ctx.showConclusion("");
    ctx.setChipValue("headCount", String(P.heads));
    if (index === 0) {
      state.swapped = 0;
      applySwaps();
      syncParamChips();
      ctx.setNarrative("笼子里有 <span class='formula'>" + P.heads + "</span> 个头、<span class='formula'>" + P.legs + "</span> 只脚。鸡 <b>2</b> 只脚，兔 <b>4</b> 只脚。先做个大胆的假设：假设全是鸡。");
      ctx.setPrimary("假设全是鸡 →", false);
    } else if (index === 1) {
      state.swapped = 0;
      applySwaps();
      ctx.setChipValue("legTotal", String(P.assume));
      ctx.setChipClass("legTotal", "");
      ctx.setNarrative("假设笼子里全都是鸡。每只鸡两只脚，脚一共是 <span class='formula'>" + P.heads + " × 2 = " + P.assume + "</span> 只。");
      ctx.setPrimary("可是不对呀 →", false);
    } else if (index === 2) {
      ctx.setChipValue("legTotal", String(P.legs));
      if (P.deficit > 0) { ctx.setChipClass("legTotal", "warn"); }
      ctx.setNarrative("笼子里其实有 <span class='formula'>" + P.legs + "</span> 只脚，比 " + P.assume +
        " <span class='formula'>多 " + P.deficit + "</span> 只。多出来的脚只能是<b>兔子的</b>——每把一只兔当成鸡，就少算了 2 只脚。");
      ctx.setPrimary(P.deficit > 0 ? "把鸡换成兔！ →" : "原来没有兔子 →", false);
    } else if (index === 3) {
      state.swapped = 0;
      applySwaps();
      ctx.setChipValue("swapCount", "0");
      ctx.setNarrative("每把一只鸡换成兔，脚就 <span class='formula'>+2</span>。缺 " + P.deficit +
        " 只脚，就要换 <span class='formula'>" + P.deficit + " ÷ 2 = " + P.rabbits + "</span> 次。来，动手换！");
      ctx.setPrimary("换一只 →", false);
    } else {
      state.swapped = P.rabbits;
      applySwaps();
      ctx.setChipValue("swapCount", String(P.rabbits));
      ctx.setChipValue("legTotal", String(P.legs));
      ctx.setChipClass("legTotal", "ok");
      ctx.setChipClass("swapCount", "ok");
      ctx.setNarrative("换完了！兔有 <span class='formula'>" + P.rabbits + "</span> 只，鸡有 <span class='formula'>" + P.chickens + "</span> 只。验算：" +
        P.chickens + " × 2 + " + P.rabbits + " × 4 = <span class='formula'>" + P.legs + "</span>，和题目一样。");
      ctx.showConclusion("✅ <b>兔 " + P.rabbits + " 只，鸡 " + P.chickens + " 只。</b><br>记住这个套路：<b>假设 → 找差 → 换回来</b>。");
      ctx.setPrimary("换个数字再玩一次", false);
    }
  }
  function swapSubline() {
    var n = state.swapped;
    return "换第 " + n + " 只，脚数 " + (P.assume + n * 2) + " 只。";
  }
  function renderSwapProgress() {
    ctx.setNarrative("已换 <span class='formula'>" + state.swapped + "</span> 只，脚数 <span class='formula'>" +
      (P.assume + state.swapped * 2) + "</span> 只。" + (state.swapped >= P.rabbits ? "换完啦！" : ""));
  }

  window.__LEARNA_PLUGIN__ = {
    paramLabels: { heads: "头数", legs: "脚数" },
    build: function () {
      svg = ctx.scene;
      P.heads = ctx.params.heads;
      P.legs = ctx.params.legs;
      recomputePlan();
      syncLegsBounds();
      rebuildScene();
    },
    enterStage: function (stageIndex, beat) {
      renderStage(stageIndex);
      if (!beat.isAuto()) { return null; }
      var sequence = Promise.resolve();
      sequence = sequence.then(function () { return beat.speakAndWait(beat.narration); });
      if (stageIndex === 3) {
        /* 逐只换兔是本幕的灵魂节拍：每换一只说一句（打样同款） */
        sequence = sequence.then(function () {
          function swapOne() {
            if (beat.cancelled()) { return; }
            if (state.swapped >= P.rabbits) { return; }
            state.swapped += 1;
            applySwaps();
            ctx.setChipValue("swapCount", String(state.swapped));
            ctx.setChipValue("legTotal", String(P.assume + state.swapped * 2));
            return beat.speakAndWait(swapSubline()).then(function () {
              return beat.sleep(350);
            }).then(swapOne);
          }
          return swapOne();
        });
      }
      return sequence;
    },
    onPrimary: function () {
      /* 非线性推进：插件自己 goto，返回 false 让引擎别再 +1 */
      if (state.stage === 3 && state.swapped < P.rabbits) {
        state.swapped += 1;
        applySwaps();
        ctx.setChipValue("swapCount", String(state.swapped));
        ctx.setChipValue("legTotal", String(P.assume + state.swapped * 2));
        renderSwapProgress();
        ctx.speakDirect(swapSubline());
        ctx.setPrimary(state.swapped >= P.rabbits ? "换完啦 →" : "再换一只 →", false);
        return false;
      }
      var next;
      if (state.stage === 2 && P.deficit <= 0) { next = 4; }
      else if (state.stage >= STAGE_COUNT - 1) { next = 0; }
      else { next = state.stage + 1; }
      ctx.gotoStage(next);
      return false;
    },
    reset: function () { ctx.gotoStage(0); },
    onParamChange: function (name, value) {
      if (name === "heads") { P.heads = value; }
      if (name === "legs") { P.legs = value; }
      syncLegsBounds();
      /* 头数变小时脚数可能被钳进新域，回读钳制后的值再重算，避免负兔数 */
      P.heads = ctx.params.heads;
      P.legs = ctx.params.legs;
      rebuildScene();
      syncParamChips();
      ctx.gotoStage(0);
    }
  };
})();
`
