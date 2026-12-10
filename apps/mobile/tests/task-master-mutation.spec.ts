/** 任务完成请求在途时不能切换主列表，避免回调作用于另一任务。 */
import { expect, test } from "@playwright/test";
import { createChildViaUi, registerViaUi } from "./helpers";

test("完成请求在途时锁住换选", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await registerViaUi(page);
  await createChildViaUi(page, "完成锁定");
  await page.getByRole("tab", { name: /今日/ }).click();
  for (const title of ["正在完成", "另一项任务"]) {
    await page.getByRole("button", { name: "新建任务", exact: true }).click();
    await page.getByPlaceholder("例如：完成数学练习册第 12 页").fill(title);
    await page.getByRole("button", { name: "保存任务", exact: true }).click();
    await expect(
      page.getByRole("button", { name: title, exact: true }),
    ).toBeVisible();
  }
  await page.getByRole("button", { name: "正在完成", exact: true }).click();
  let release: (() => void) | undefined;
  let markStarted: (() => void) | undefined;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  const started = new Promise<void>((resolve) => {
    markStarted = resolve;
  });
  await page.route("**/api/v1/children/*/tasks/*/complete", async (route) => {
    markStarted?.();
    await waiting;
    await route.continue();
  });
  await page.getByRole("button", { name: "完成这项作业", exact: true }).click();
  await started;
  await expect(
    page.getByRole("button", { name: "另一项任务", exact: true }),
  ).toBeDisabled();
  release?.();
  await expect(
    page.getByText("这一件，完成啦！", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "另一项任务", exact: true }),
  ).toBeEnabled();
});
