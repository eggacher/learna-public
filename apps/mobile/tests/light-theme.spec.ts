/** S24 浅色方案：设置已并入「我的」，不再提供主题切换，账号与复习入口仍可达。 */
import { expect, test } from "@playwright/test";
import { registerViaUi } from "./helpers";

test("注册主按钮采用原型强调色", async ({ page }) => {
  await page.goto("/register");
  const submit = page.getByRole("button", { name: "创建账号", exact: true });
  await expect(submit).toBeVisible();
  await expect(submit).toHaveCSS("background-color", "rgb(255, 107, 74)");
});

test("我的页保留账号入口并移除主题开关", async ({ page }) => {
  await registerViaUi(page);
  await page.getByRole("tab", { name: /我的/ }).click();
  await expect(
    page.getByRole("button", { name: "深色", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "跟随系统", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "退出登录", exact: true }),
  ).toBeVisible();
});
