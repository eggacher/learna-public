/** 动画制作的步骤文案与没做成时的原因（S34）：只说系统在做什么，不带答案数值。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { animationStepLines, describeAnimationFailure, describeAnimationProgress } from "../lib/animation-progress.ts";

test("步骤表逐行翻成孩子看得懂的话，带个数的步骤只说个数", () => {
  const lines = animationStepLines({
    steps: [
      { key: "SOLVE", status: "DONE", count: 2 },
      { key: "WRITE", status: "DONE" },
      { key: "RENDER", status: "RUNNING" },
    ],
  });
  assert.deepEqual(lines, [
    { key: "SOLVE", status: "DONE", text: "已解出 2 个结果" },
    { key: "WRITE", status: "DONE", text: "动画页面写好了" },
    { key: "RENDER", status: "RUNNING", text: "正在跑一遍页面" },
  ]);
});

test("没通过的步骤说没通过；没有步骤表时返回空数组", () => {
  const failed = animationStepLines({ steps: [{ key: "SOLVE", status: "FAILED" }] });
  assert.equal(failed[0].text, "这道题没解出来");
  assert.deepEqual(animationStepLines(undefined), []);
  assert.deepEqual(animationStepLines({ steps: [] }), []);
});

test("制作中的一句话由步骤拼成，没有步骤表时用总括那句", () => {
  assert.equal(
    describeAnimationProgress({ steps: [{ key: "SOLVE", status: "RUNNING" }] }),
    "正在看题并解一遍，你可以先看上面的解法。",
  );
  assert.equal(describeAnimationProgress(undefined), "正在制作动画，你可以先看上面的解法。");
});

test("没做成：只有「算不出」把模型给的原因接在后面，其余分类不理会详情", () => {
  assert.equal(
    describeAnimationFailure("UNSOLVABLE", "只知道共有 35 个头，缺少总脚数"),
    "这道题算不出结果，所以没做动画。（只知道共有 35 个头，缺少总脚数）",
  );
  // 条件不够、不是数学题、没有可复算的数值答案都算「算不出」：固定文案不下结论说缺条件。
  assert.equal(describeAnimationFailure("UNSOLVABLE", "  "), "这道题算不出结果，所以没做动画。");
  assert.equal(describeAnimationFailure("SOLVE_MISMATCH", "算式结果与独立答案不一致"), "我没能把这道题算对，先看上面的解法吧。");
  assert.equal(describeAnimationFailure("ATTEMPTS_EXHAUSTED", "页面里有外部链接"), "动画这次没做出来，可以继续看上面的解法。");
  assert.equal(describeAnimationFailure(undefined), "这次没能生成动画，可以继续看上面的解法。");
});
