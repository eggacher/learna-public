/** 宽屏换选时，上一任务迟到的专注记录不能覆盖当前任务。 */
import { expect, test } from "@playwright/test";
import { createChildViaUi, registerViaUi } from "./helpers";

test("旧任务专注记录迟到时不覆盖新任务", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await registerViaUi(page);
  await createChildViaUi(page, "记录隔离");
  await page.getByRole("tab", { name: /今日/ }).click();
  await page.getByRole("button", { name: "新建任务", exact: true }).click();
  await page
    .getByPlaceholder("例如：完成数学练习册第 12 页")
    .fill("已有记录任务");
  await page.getByRole("button", { name: "保存任务", exact: true }).click();
  await page.getByRole("button", { name: "已有记录任务", exact: true }).click();
  await expect(page).toHaveURL(/\/task\/[0-9A-HJKMNP-TV-Z]{26}/);
  const firstTaskId = new URL(page.url()).pathname.split("/").pop();
  expect(firstTaskId).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
  await page.getByRole("button", { name: "开始专注", exact: true }).click();
  await expect(page.getByText("专注中", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "完成这项作业", exact: true }).click();
  await page
    .getByRole("button", { name: "不用检查，回到今日", exact: true })
    .click();
  await page.getByRole("button", { name: "新建任务", exact: true }).click();
  await page
    .getByPlaceholder("例如：完成数学练习册第 12 页")
    .fill("没有记录任务");
  await page.getByRole("button", { name: "保存任务", exact: true }).click();

  let release: (() => void) | undefined;
  let markStarted: (() => void) | undefined;
  let markFinished: (() => void) | undefined;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  const started = new Promise<void>((resolve) => {
    markStarted = resolve;
  });
  const finished = new Promise<void>((resolve) => {
    markFinished = resolve;
  });
  await page.route(
    `**/tasks/${firstTaskId}/focus-sessions**`,
    async (route) => {
      const response = await route.fetch();
      markStarted?.();
      await waiting;
      await route.fulfill({ response });
      markFinished?.();
    },
  );
  await page.getByRole("button", { name: "已有记录任务", exact: true }).click();
  await started;
  await page.getByRole("button", { name: "没有记录任务", exact: true }).click();
  const currentHistory = page.getByText("累计专注 00:00 · 共 0 轮", {
    exact: true,
  });
  await expect(currentHistory).toBeVisible();
  release?.();
  await finished;
  await expect(currentHistory).toBeVisible();
});
