/** 次级页面真实链路：空态、输入、档案设置与学情入口。 */
import { test, expect } from "@playwright/test";
import { createChildViaUi, registerViaUi } from "./helpers";

test("解惑保留输入、拍照和语音入口", async ({ page }) => {
  await registerViaUi(page);
  await createChildViaUi(page, "对话测试");
  await page.getByRole("tab", { name: /解惑/ }).click();
  await expect(
    page.getByText("今天，哪里卡住了？", { exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("解惑对话", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "拍照搜题", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "语音输入", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("网页版不支持录音，请在手机上按住说话，或直接打字。", {
      exact: true,
    }),
  ).toBeVisible();
  const input = page.getByPlaceholder("写下你的问题…");
  await input.fill("这道题从哪里开始？");
  await page.getByRole("button", { name: "发送", exact: true }).click();
  await expect(
    page.getByText("这道题从哪里开始？", { exact: true }),
  ).toBeVisible();
  await expect(input).toBeVisible();
});

test("错题本区分无档案、真实空态和筛选空态", async ({ page }) => {
  await registerViaUi(page);
  await page.getByRole("tab", { name: /错题本/ }).click();
  await expect(page.getByText("还没有孩子档案", { exact: true })).toBeVisible();
  await createChildViaUi(page, "错题测试");
  await page.getByRole("tab", { name: /错题本/ }).click();
  await expect(page.getByLabel("收录入口", { exact: true })).toBeVisible();
  await expect(
    page.getByText("错题本还是空的。", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText(/示例题目/)).toHaveCount(0);
  await expect(page.getByText("已加载 0 道", { exact: true })).toBeVisible();
  for (const subject of ["数学", "英语"]) {
    await page.getByRole("button", { name: subject, exact: true }).click();
    await expect(
      page.getByText("这个学科还没有错题。", { exact: true }),
    ).toBeVisible();
  }
  await page.getByRole("button", { name: "全部", exact: true }).click();
  await expect(
    page.getByText("错题本还是空的。", { exact: true }),
  ).toBeVisible();
});

test("学情区分无档案和真实空数据，并可进入周报", async ({ page }) => {
  await registerViaUi(page);
  await page.getByRole("tab", { name: /学情/ }).click();
  await expect(page.getByText("还没有孩子档案", { exact: true })).toBeVisible();
  await createChildViaUi(page, "学情测试");
  await page.getByRole("tab", { name: /学情/ }).click();
  await expect(
    page.getByText("近 7 天单轮达成率", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("还没有可统计的专注轮次", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("参与统计的专注轮次", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "月无忘 · 查看这周的周报", exact: true })
    .click();
  await expect(page).toHaveURL(/\/report/);
  // Tab 页面不会卸载，隐藏屏幕里也可能有「返回」；只点可见的那个。
  await page
    .getByRole("button", { name: "返回", exact: true })
    .filter({ visible: true })
    .first()
    .click();
  // 学情右栏是最近 7 天的日期条：默认选中今天，可回看前一天。
  const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];
  const dayLabel = (offset: number) => {
    const day = new Date(Date.now() + 8 * 3600000 - offset * 86400000);
    return `${day.getUTCMonth() + 1}月${day.getUTCDate()}日 · 周${WEEKDAYS[day.getUTCDay()]}`;
  };
  await expect(
    page.getByRole("button", { name: dayLabel(0), exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: dayLabel(6), exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: dayLabel(1), exact: true }).click();
  // 选中态看面板右上角的日期：日期条的 aria-selected 在 web 上不可靠。
  const yesterday = new Date(Date.now() + 8 * 3600000 - 86400000);
  await expect(
    page.getByText(
      `${yesterday.getUTCMonth() + 1}月${yesterday.getUTCDate()}日`,
      { exact: true },
    ),
  ).toBeVisible();
  await expect(page.getByText("这一天没有任务记录。", { exact: true })).toBeVisible();
});

test("我的页面管理档案，复习题量在同页保存", async ({ page }) => {
  const account = await registerViaUi(page);
  await page.getByRole("tab", { name: /我的/ }).click();
  await expect(
    page.getByText("还没有孩子档案。先创建一个，再开始安排今天的学习。", {
      exact: true,
    }),
  ).toBeVisible();
  await page.getByRole("button", { name: "添加孩子档案", exact: true }).click();
  await page.getByPlaceholder("孩子昵称").fill("小树");
  await page.getByRole("button", { name: "创建档案", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "小树 · 六年级", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "编辑档案资料", exact: true }).click();
  await page.getByLabel("编辑孩子昵称").fill("小林");
  await page.getByRole("button", { name: "初一", exact: true }).click();
  await page.getByRole("button", { name: "保存修改", exact: true }).click();
  await expect(
    page.getByText("档案资料已更新。", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "小林 · 初一", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "深色", exact: true }),
  ).toHaveCount(0);
  // 账号区显示登录用户名（原型「登录账号 · xxx」）
  await expect(page.getByText(`登录账号 · ${account.username}`, { exact: true })).toBeVisible();
  const limitInput = page.getByLabel("每天复习题量", { exact: true });
  await expect(limitInput).toHaveValue("10");
  // 步进器：− 夹在 10 道下限，＋ 递增 10
  await page.getByRole("button", { name: "减少 10 道", exact: true }).click();
  await expect(limitInput).toHaveValue("10");
  await page.getByRole("button", { name: "增加 10 道", exact: true }).click();
  await expect(limitInput).toHaveValue("20");
  await limitInput.fill("10");
  const saveAction = page.getByRole("button", {
    name: "保存题量设置",
    exact: true,
  });
  await limitInput.fill("5");
  await saveAction.click();
  await expect(
    page.getByText("请输入 10–100 的整数。", { exact: true }),
  ).toBeVisible();
  await limitInput.fill("20");
  await saveAction.click();
  await expect(
    page.getByText("已保存，将从明天开始生效。", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("待生效：每天 20 道", { exact: true }),
  ).toBeVisible();
});
