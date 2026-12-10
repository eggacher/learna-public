/**
 * 列表摘录的纯文本化：剥定界符之外，还要把 LaTeX 写法压成可读字符，
 * 否则「2$\frac{1}{4}$x」在列表里仍显示成 `2\frac{1}{4}x`。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { plainFormulaText } from "../lib/formula-plain.ts";

test("带定界符的分数压成带分数写法，读起来不歧义", () => {
  assert.equal(plainFormulaText("(4) 2$\\frac{1}{4}$x=3."), "(4) 2又1/4x=3.");
});

test("裸 LaTeX 同样处理：分母分子不再露反斜杠", () => {
  assert.equal(plainFormulaText("2-\\frac{1}{4}x=3"), "2-1/4x=3");
  assert.equal(plainFormulaText("45，\\frac{1}{2}\\pi"), "45，1/2π");
});

test("根号、上下标与常见运算符换成可读字符", () => {
  assert.equal(plainFormulaText("$\\sqrt{2}$ 与 $x^{2}$"), "√2 与 x^2");
  assert.equal(plainFormulaText("$a\\times b\\div c$"), "a×b÷c");
  assert.equal(plainFormulaText("$\\angle BOC\\le 90$"), "∠BOC≤90");
});

test("没有公式的文本原样保留，多余空白压成一个空格", () => {
  assert.equal(plainFormulaText("12 × 9  的积是多少？"), "12 × 9 的积是多少？");
});
