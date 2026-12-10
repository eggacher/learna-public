/** 错题列表只对完整且合法的公式启用排版，截断摘要回退纯文本。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { hasRenderableFormulaExcerpt } from "../lib/formula-excerpt.ts";

test("完整分数及多段公式启用排版", () => {
  assert.equal(hasRenderableFormulaExcerpt("(4) 2$\\frac{1}{4}$x=3."), true);
  assert.equal(hasRenderableFormulaExcerpt("$x^2$ 和 $\\pi$"), true);
  assert.equal(hasRenderableFormulaExcerpt("\\(x+1\\)"), true);
});

test("普通文本、裸命令、截断定界符及不合法公式回退", () => {
  for (const text of ["普通题目", "2\\frac{1}{4}", "$\\frac{1}{4", "$\\frac{1}$", "$x$ 和 $y", "$x$ 与 \\frac{1}{2}"]) {
    assert.equal(hasRenderableFormulaExcerpt(text), false, text);
  }
});
