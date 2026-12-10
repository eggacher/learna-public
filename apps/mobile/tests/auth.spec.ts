/**
 * S1 小步 C 认证链路（真实后端）：
 * AC-039 注册与重名 409、AC-038 错误凭据 401、登出吊销、AC-009 换设备恢复、
 * AC-055 断网全局提示不显示成功、401 静默刷新重放。
 */
import { test, expect } from "@playwright/test";
import {
  createChildViaUi,
  freshAccount,
  loginViaUi,
  registerViaUi,
} from "./helpers";

test("AC-039/038 注册、登出、重名与错误凭据的表单反馈", async ({ page }) => {
  const account = await registerViaUi(page);

  // 登出：确认对话框 → 回登录页
  await page.getByRole("tab", { name: /我的/ }).click();
  await page.getByRole("button", { name: "退出登录", exact: true }).click();
  await page.getByRole("button", { name: "退出", exact: true }).click();
  await expect(page.getByLabel("用户名", { exact: true })).toBeVisible();

  // AC-039 重名 409：用户名已被占用
  await page.goto("/register");
  await page.getByLabel("用户名", { exact: true }).fill(account.username);
  await page.getByLabel("密码", { exact: true }).fill(account.password);
  await page
    .getByLabel("确认密码", { exact: true })
    .fill(account.password);
  await page.getByRole("button", { name: "创建账号", exact: true }).click();
  await expect(
    page.getByText("用户名已被占用，换一个试试。", { exact: true }),
  ).toBeVisible();

  // AC-038 错误凭据 401：不区分用户名是否存在
  await page.goto("/account");
  await page.getByLabel("用户名", { exact: true }).fill(account.username);
  await page.getByLabel("密码", { exact: true }).fill("wrong-password-999");
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await expect(
    page.getByText("用户名或密码不正确。", { exact: true }),
  ).toBeVisible();

  // 正确凭据重新登录成功
  await loginViaUi(page, account);
});

test("AC-009 换设备登录后档案恢复", async ({ browser, viewport }) => {
  const contextA = await browser.newContext({ viewport });
  const pageA = await contextA.newPage();
  const account = await registerViaUi(pageA);
  await createChildViaUi(pageA, "小禾");

  // 换设备 = 全新浏览器上下文（无本地存储、无内存数据）
  const contextB = await browser.newContext({ viewport });
  const pageB = await contextB.newPage();
  await loginViaUi(pageB, account);
  await pageB.getByRole("tab", { name: /我的/ }).click();
  await expect(
    pageB.getByRole("button", { name: "小禾 · 六年级", exact: true }),
  ).toBeVisible();
  await expect(
    pageB.getByText("六年级 · 当前孩子档案", { exact: true }),
  ).toBeVisible();

  await contextA.close();
  await contextB.close();
});

test("AC-055 断网时全局提示且不显示成功，恢复后可重试", async ({ page }) => {
  await registerViaUi(page);
  await page.getByRole("tab", { name: /我的/ }).click();
  await page.getByRole("button", { name: "添加孩子档案", exact: true }).click();
  await page.getByPlaceholder("孩子昵称").fill("小网");

  await page.context().setOffline(true);
  await page.getByRole("button", { name: "创建档案", exact: true }).click();
  await expect(page.getByRole("alert", { name: "网络丢失了" })).toBeVisible();
  // 未完成的请求不得显示成功（AC-055）
  await expect(page.getByText("档案已创建。", { exact: true })).toHaveCount(0);
  await expect(page.getByText("小网", { exact: true })).toHaveCount(0);

  await page.context().setOffline(false);
  await page.getByRole("button", { name: "创建档案", exact: true }).click();
  await expect(page.getByText("档案已创建。", { exact: true })).toBeVisible();
});

test("access 令牌失效时静默刷新重放，不跳登录页", async ({ page }) => {
  await registerViaUi(page);
  // 模拟 access 过期：本地存储换成坏令牌后重进 App，静默刷新应兜住
  await page.evaluate(() =>
    localStorage.setItem("learna.accessToken", "tampered-token"),
  );
  await page.reload();
  await page.getByRole("tab", { name: /我的/ }).click();
  await expect(
    page.getByText("还没有孩子档案。先创建一个，再开始安排今天的学习。", {
      exact: true,
    }),
  ).toBeVisible();
});

test("refresh 令牌失效时清理会话并跳登录页", async ({ page }) => {
  const account = await registerViaUi(page);
  // 模拟令牌全部失效（access 被顶掉、refresh 被吊销）：重进 App 后
  // 受保护页首次 API 调用 401 → 静默刷新也 401 → 清理会话，门禁跳登录
  await page.evaluate(() => {
    localStorage.setItem("learna.accessToken", "tampered-access-token");
    localStorage.setItem("learna.refreshToken", "revoked-refresh-token");
  });
  await page.reload();
  await expect(page.getByRole("tab", { name: /我的/ })).toBeVisible({
    timeout: 15000,
  });
  await page.getByRole("tab", { name: /我的/ }).click();
  await expect(page.getByLabel("用户名", { exact: true })).toBeVisible({
    timeout: 15000,
  });
  // 会话已清理：原账号重新登录能回到 App（账号本身不受本地令牌影响）
  await loginViaUi(page, account);
});
