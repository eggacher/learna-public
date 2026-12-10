/** 解惑候选和孩子消息中的截断公式仍应以数学格式显示。 */
import { expect, test } from "@playwright/test";
import { mathBody } from "../components/math/math-html";

test("截断的候选题干及引用消息保留可读公式", () => {
  const excerpt = "当$a$是正整数时，整式 $a^3-3a^2+7a+7+(3-2a+3a^2-a^...";
  for (const text of [excerpt, `上次那道「${excerpt}」我还是不会`]) {
    const html = mathBody(text);
    expect(html.match(/class="katex"/g)).toHaveLength(2);
    expect(html).not.toContain("katex-error");
    expect(html).toContain("...");
  }
});

test("完整公式和普通省略号保持原意", () => {
  expect(mathBody("计算 $a^3$...")).toBe(`${mathBody("计算 $a^3$")}...`);
  expect(mathBody("再想一想...")).toBe("再想一想...");
});
