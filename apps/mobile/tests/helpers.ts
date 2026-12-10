/**
 * e2e 公共流程：要求真实后端在线（对齐仓库“真实链路”测试纪律），
 * 通过注册/登录 UI 建立全新会话——随机用户名隔离数据（对齐后端测试约定）。
 */
import { expect, type Page } from "@playwright/test";

export interface E2eAccount {
  username: string;
  password: string;
}

/** 落地判定：新账号的任务数是 0，不能写死 / 3（S2 起不再播种示例任务）。 */
const LANDED_TODAY_LABEL = /^今日任务进度：0 \/ \d+ 项已完成$/;

/** 随机用户名 + 固定密码；后端规则：用户名 3-32 字符、密码 ≥ 8 位。 */
export function freshAccount(): E2eAccount {
  return {
    username: "e2e_" + Math.random().toString(36).slice(2, 10),
    password: "e2e-pass-12345",
  };
}

/** 在注册页直接建立全新账号（注册成功即登录，S1 口径），落到今日页。 */
export async function registerViaUi(
  page: Page,
  account: E2eAccount = freshAccount(),
): Promise<E2eAccount> {
  await page.goto("/register");
  await page.getByLabel("用户名", { exact: true }).fill(account.username);
  await page.getByLabel("密码", { exact: true }).fill(account.password);
  await page
    .getByLabel("确认密码", { exact: true })
    .fill(account.password);
  await page.getByRole("button", { name: "创建账号", exact: true }).click();
  await expect(page.getByLabel(LANDED_TODAY_LABEL)).toBeVisible();
  return account;
}

/** 用已有账号从登录页登录（换设备恢复场景），落到今日页。 */
export async function loginViaUi(page: Page, account: E2eAccount): Promise<void> {
  await page.goto("/account");
  await page.getByLabel("用户名", { exact: true }).fill(account.username);
  await page.getByLabel("密码", { exact: true }).fill(account.password);
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await expect(page.getByLabel(LANDED_TODAY_LABEL)).toBeVisible();
}

/** 在「我的」页新建孩子档案（默认六年级），返回档案昵称。 */
export async function createChildViaUi(
  page: Page,
  nickname: string,
): Promise<void> {
  await page.getByRole("tab", { name: /我的/ }).click();
  await page
    .getByRole("button", { name: "添加孩子档案", exact: true })
    .click();
  await page.getByPlaceholder("孩子昵称").fill(nickname);
  await page.getByRole("button", { name: "创建档案", exact: true }).click();
  // 档案行把昵称和年级分成两段视觉文本，用无障碍名称确认建好了。
  await expect(
    page.getByRole("button", { name: `${nickname} · 六年级`, exact: true }),
  ).toBeVisible();
}
