/** 新建任务的固定主操作：两种窗口下滚动表单仍能看到保存按钮。 */
import { expect, test } from "@playwright/test";
import { createChildViaUi, registerViaUi } from "./helpers";

test("新建任务等待档案时不误报无档案", async ({ page }) => {
  await registerViaUi(page);
  let release: (() => void) | undefined;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/v1/children", async (route) => {
    if (route.request().method() === "GET") {
      await pending;
    }
    await route.continue();
  });
  await page.goto("/task/new");
  await expect(
    page.getByLabel("正在读取孩子档案", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("先创建孩子档案，再安排任务。", { exact: true }),
  ).toHaveCount(0);
  release?.();
  await expect(
    page.getByText("先创建孩子档案，再安排任务。", { exact: true }),
  ).toBeVisible();
});

test("新建任务档案读取失败后可重试", async ({ page }) => {
  await registerViaUi(page);
  let fail = true;
  await page.route("**/api/v1/children", async (route) => {
    if (fail && route.request().method() === "GET") {
      fail = false;
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ title: "不可用" }),
      });
      return;
    }
    await route.continue();
  });
  await page.goto("/task/new");
  await expect(page.getByText("档案没读出来", { exact: true })).toBeVisible();
  await expect(
    page.getByText("先创建孩子档案，再安排任务。", { exact: true }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "重试", exact: true }).click();
  await expect(
    page.getByText("先创建孩子档案，再安排任务。", { exact: true }),
  ).toBeVisible();
});

test("新建任务宽屏显示主列表，切换尺寸保留草稿", async ({ page }) => {
  await registerViaUi(page);
  await createChildViaUi(page, "主从测试");
  await page.getByRole("tab", { name: /今日/ }).click();
  await page.getByRole("button", { name: "新建任务", exact: true }).click();
  await page.getByPlaceholder("例如：完成数学练习册第 12 页").fill("已有任务");
  await page.getByRole("button", { name: "保存任务", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "已有任务", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "新建任务", exact: true }).click();
  const input = page.getByPlaceholder("例如：完成数学练习册第 12 页");
  await input.fill("还未保存的任务");
  await page.setViewportSize({ width: 1097, height: 686 });
  await expect(page.getByLabel("任务主列表", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "已有任务", exact: true }),
  ).toBeVisible();
  await expect(input).toHaveValue("还未保存的任务");
  await page.getByRole("button", { name: "已有任务", exact: true }).click();
  await expect(page).toHaveURL(/\/task\/[0-9A-HJKMNP-TV-Z]{26}/);
  await page.getByRole("button", { name: "返回", exact: true }).filter({ visible: true }).click();
  await expect(input).toHaveValue("还未保存的任务");
  await page.setViewportSize({ width: 686, height: 1097 });
  await expect(page.getByLabel("任务主列表", { exact: true })).toHaveCount(0);
  await expect(input).toHaveValue("还未保存的任务");
});

test("新建任务滚动时主操作仍可见", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await registerViaUi(page);
  await createChildViaUi(page, "键盘测试");
  await page.getByRole("tab", { name: /今日/ }).click();
  await page.getByRole("button", { name: "新建任务", exact: true }).click();
  const save = page.getByRole("button", { name: "保存任务", exact: true });
  await expect(save).toBeVisible();
  const before = await save.boundingBox();
  expect(before).not.toBeNull();
  await page.getByLabel("提醒时间", { exact: true }).focus();
  await page.getByLabel("提醒时间", { exact: true }).fill("19:30");
  await page.getByText("每日打卡", { exact: true }).scrollIntoViewIfNeeded();
  const after = await save.boundingBox();
  expect(after).not.toBeNull();
  expect(Math.abs(after!.y - before!.y)).toBeLessThanOrEqual(1);
  await expect(save).toBeVisible();
});
