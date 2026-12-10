/** S24 基础外框：真实登录后按窗口尺寸切换主导航，不改变当前路由。 */
import { expect, test } from "@playwright/test";
import { createChildViaUi, registerViaUi } from "./helpers";

test("窗口切换时保留页面输入状态", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await registerViaUi(page);
  await createChildViaUi(page, "窗口测试");
  await page.getByRole("tab", { name: /解惑/ }).click();
  const input = page.getByPlaceholder("写下你的问题…");
  await input.fill("尚未发送的草稿");
  await page.setViewportSize({ width: 1097, height: 686 });
  await expect(page.getByLabel("主导航", { exact: true })).toBeVisible();
  await expect(input).toHaveValue("尚未发送的草稿");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(input).toHaveValue("尚未发送的草稿");
});

test("运行时切换手机与平板导航，二级页保留平板导航", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await registerViaUi(page);
  await expect(page.getByRole("tab", { name: /我的/ })).toBeVisible();
  await expect(page.getByLabel("主导航", { exact: true })).toHaveCount(0);

  await page.setViewportSize({ width: 1097, height: 686 });
  await expect(page.getByLabel("主导航", { exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "我的", exact: true }).click();
  await expect(
    page.getByRole("tab", { name: "我的", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await page.goto("/report");
  await expect(page.getByLabel("主导航", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("tab", { name: "学情", exact: true }),
  ).toHaveAttribute("aria-selected", "true");

  await page.setViewportSize({ width: 686, height: 1097 });
  await expect(page.getByLabel("主导航", { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByLabel("主导航", { exact: true })).toHaveCount(0);
});
