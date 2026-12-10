/** 真实任务链路与基础视觉约束；不再依赖已下线的演示任务或深色主题。 */
import { test, expect, type Page } from "@playwright/test";
import { createChildViaUi, registerViaUi } from "./helpers";

// 平板推入新页后，被盖住的旧页面仍挂在 DOM 里（零尺寸冻结），断言只认可见的那个。
function visibleProgress(page: Page, label: string) {
  return page.getByLabel(label, { exact: true }).locator("visible=true");
}

async function createTask(page: Page, title: string) {
  await page.getByRole("tab", { name: /今日/ }).click();
  await page.getByRole("button", { name: "新建任务", exact: true }).click();
  await page.getByPlaceholder("例如：完成数学练习册第 12 页").fill(title);
  await page.getByRole("button", { name: "保存任务", exact: true }).click();
  await expect(
    page.getByRole("button", { name: title, exact: true }),
  ).toBeVisible();
}

test("专注求助、直接完成与孩子数据隔离", async ({ page }) => {
  await registerViaUi(page);
  await createChildViaUi(page, "任务孩子");
  await createTask(page, "原型真实任务");
  await page.getByRole("button", { name: "原型真实任务", exact: true }).click();
  await page.getByRole("button", { name: "开始专注", exact: true }).click();
  await expect(page.getByText("专注中", { exact: true })).toBeVisible();
  await page
    .getByRole("button", { name: "卡住了，问小书童", exact: true })
    .click();
  await expect(page.getByPlaceholder("写下你的问题…")).toBeVisible();
  await page.getByRole("button", { name: "返回", exact: true }).click();
  await page.getByRole("button", { name: "完成这项作业", exact: true }).click();
  await expect(
    page.getByText("这一件，完成啦！", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "不用检查，回到今日", exact: true })
    .click();
  await createChildViaUi(page, "另一个孩子");
  await page.getByRole("tab", { name: /今日/ }).click();
  await expect(
    visibleProgress(page, "今日任务进度：0 / 0 项已完成"),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "原型真实任务", exact: true }),
  ).toHaveCount(0);
});

test("减少动态效果时仍能完成任务并返回", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await registerViaUi(page);
  await createChildViaUi(page, "减少动效");
  await createTask(page, "减少动效任务");
  await page.getByRole("button", { name: "减少动效任务", exact: true }).click();
  await page.getByRole("button", { name: "完成这项作业", exact: true }).click();
  await expect(
    page.getByText("这一件，完成啦！", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "拍照检查作业", exact: true }),
  ).toBeEnabled();
  await page
    .getByRole("button", { name: "不用检查，回到今日", exact: true })
    .click();
  // 等返回过渡结束，避免新旧两个任务页同时挂在 DOM 里被严格模式算作重复。
  await expect(
    page.getByText("这一件，完成啦！", { exact: true }),
  ).toBeHidden();
  await expect(
    visibleProgress(page, "今日任务进度：1 / 1 项已完成"),
  ).toBeVisible();
});

test("真实任务保留进度与无障碍描述", async ({ page }) => {
  await registerViaUi(page);
  await createChildViaUi(page, "任务元数据");
  await createTask(page, "元数据任务");
  await expect(
    visibleProgress(page, "今日任务进度：0 / 1 项已完成"),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "元数据任务", exact: true }),
  ).toHaveAccessibleDescription(/第 1 步，共 1 步；接下来；数学，预计 20 分钟/);
  await expect(
    page.getByRole("button", { name: "新建任务", exact: true }),
  ).toBeEnabled();
  await expect(
    page.getByRole("button", { name: "检查作业", exact: true }),
  ).toBeEnabled();
});

test("浅色次要操作保留边界与可触控尺寸", async ({ page }) => {
  await registerViaUi(page);
  await createChildViaUi(page, "次要操作");
  await createTask(page, "次要按钮任务");
  await page.getByRole("button", { name: "次要按钮任务", exact: true }).click();
  const complete = page.getByRole("button", {
    name: "完成这项作业",
    exact: true,
  });
  await expect(complete).toBeEnabled();
  await expect(complete).toHaveCSS("border-top-width", "1px");
  await expect(complete).toHaveCSS("border-top-color", "rgb(227, 231, 239)");
  const box = await complete.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.height).toBeGreaterThanOrEqual(44);
});

/* 真实批改申诉由 grading-s4 覆盖；真实收录、去重与复习判定由 mistakes-s5 覆盖。 */
