/** S24 主从详情：宽屏原地换选，专注期间不切换任务。 */
import { expect, test, type Page } from "@playwright/test";
import { createChildViaUi, registerViaUi } from "./helpers";

async function createTask(page: Page, title: string) {
  await page.getByRole("button", { name: "新建任务", exact: true }).click();
  await page.getByPlaceholder("例如：完成数学练习册第 12 页").fill(title);
  await page.getByRole("button", { name: "保存任务", exact: true }).click();
  await expect(
    page.getByRole("button", { name: title, exact: true }),
  ).toBeVisible();
}

test("宽屏详情换选修改参数而不重挂布局", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await registerViaUi(page);
  await createChildViaUi(page, "主从验收");
  await page.getByRole("tab", { name: /今日/ }).click();
  await createTask(page, "第一项任务");
  await createTask(page, "第二项任务");
  await page.getByRole("button", { name: "第一项任务", exact: true }).click();
  await expect(page.getByTestId("task-detail-layout")).toBeVisible();
  const firstUrl = page.url();
  const layout = page.getByTestId("task-detail-layout");
  await layout.evaluate((element) => {
    element.setAttribute("data-layout-probe", "保留");
  });
  await page.getByRole("button", { name: "查看专注记录", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "收起专注记录", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "第二项任务", exact: true }).click();
  await expect(page).not.toHaveURL(firstUrl);
  await expect(page.getByTestId("task-detail-layout")).toHaveAttribute(
    "data-layout-probe",
    "保留",
  );
  await expect(
    page.getByRole("button", { name: "第二项任务", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(
    page.getByRole("button", { name: "查看专注记录", exact: true }),
  ).toBeVisible();
  await page.setViewportSize({ width: 686, height: 1097 });
  await expect(page.getByLabel("任务主列表", { exact: true })).toHaveCount(0);
  await expect(page.getByTestId("task-detail-layout")).toHaveAttribute(
    "data-layout-probe",
    "保留",
  );
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(
    page.getByRole("button", { name: "第二项任务", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await page.getByRole("button", { name: "完成这项作业", exact: true }).click();
  await expect(
    page.getByText("这一件，完成啦！", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "第一项任务", exact: true }).click();
  await expect(page.getByText("这一件，完成啦！", { exact: true })).toHaveCount(
    0,
  );
  await expect(
    page.getByRole("button", { name: "查看专注记录", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "返回", exact: true })
    .filter({ visible: true })
    .click();
  await expect(
    page.getByRole("button", { name: "第一项任务", exact: true }),
  ).toBeVisible();
});

test("专注进行中不能从主列表换选", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await registerViaUi(page);
  await createChildViaUi(page, "专注验收");
  await page.getByRole("tab", { name: /今日/ }).click();
  await createTask(page, "专注第一项");
  await createTask(page, "专注第二项");
  await page.getByRole("button", { name: "专注第一项", exact: true }).click();
  await page.getByRole("button", { name: "开始专注", exact: true }).click();
  await expect(page.getByText("专注中", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "专注第二项", exact: true }),
  ).toBeDisabled();
});

test("BUG-001：新建任务可选中学副科，保存后原样显示不再变成英语", async ({ page, request }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  // 账号与档案走接口建在隔离门禁栈上，并把 App 的 API 也钉到同一网关：
  // 本机 `.env.local` 会覆盖 EXPO_PUBLIC_API_BASE_URL 指向日常栈，不注入就会出现
  // 「UI 注册在 A 库、断言查 B 库」的假绿/假红。
  const gateway = process.env.EXPO_PUBLIC_API_BASE_URL ?? "http://localhost:3000";
  const account = {
    username: `subj_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    password: "test-password-123",
  };
  const registered = await request.post(`${gateway}/api/v1/auth/register`, { data: account });
  expect(registered.status()).toBe(201);
  const { accessToken, refreshToken } = await registered.json();
  const headers = { authorization: `Bearer ${accessToken}` };
  const created = await request.post(`${gateway}/api/v1/children`, {
    headers,
    data: { nickname: "副科测试", gradeLevel: "GRADE_6" },
  });
  expect(created.status()).toBe(201);
  const { childId } = await created.json();
  await page.addInitScript(({ access, refresh, localGateway }) => {
    localStorage.setItem("learna.accessToken", access);
    localStorage.setItem("learna.refreshToken", refresh);
    const nativeFetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
      if (typeof input === "string" && /^https?:/.test(input)) {
        const url = new URL(input);
        if (url.pathname.startsWith("/api/v1/")) return nativeFetch(localGateway + url.pathname + url.search, init);
      }
      return nativeFetch(input, init);
    };
  }, { access: accessToken, refresh: refreshToken, localGateway: gateway });

  await page.goto("/");
  await page.getByRole("button", { name: "新建任务", exact: true }).click();

  // 学科选择器是一组单选，必须包含道法/历史/地理/物理/化学/生物/其他，且默认选中数学。
  const group = page.getByRole("radiogroup", { name: "选择学科", exact: true });
  await expect(group).toBeVisible();
  for (const label of ["数学", "语文", "英语", "道法", "历史", "地理", "物理", "化学", "生物", "其他"]) {
    await expect(group.getByRole("radio", { name: label, exact: true })).toBeVisible();
  }
  await expect(group.getByRole("radio", { name: "数学", exact: true })).toHaveAttribute("aria-checked", "true");

  const cases: [string, string, string][] = [
    ["道法", "道法练习册", "MORALITY"],
    ["历史", "历史背诵", "HISTORY"],
    ["地理", "地理填图", "GEOGRAPHY"],
  ];
  for (const [index, [label, title]] of cases.entries()) {
    // 保存后右侧面板会离开新建页：第一条已在表单里，之后每条都从「新建任务」重新进入。
    if (index > 0) {
      await page.getByRole("button", { name: "新建任务", exact: true }).click();
      await expect(group).toBeVisible();
    }
    await group.getByRole("radio", { name: label, exact: true }).click();
    await page.getByPlaceholder("例如：完成数学练习册第 12 页").fill(title);
    await page.getByRole("button", { name: "保存任务", exact: true }).click();
    await expect(page.getByRole("button", { name: new RegExp(title) })).toBeVisible();
  }
  // 直接核对服务端落库值：三科之外的学科不能被静默写成 ENGLISH。
  const today = await (await request.get(`${gateway}/api/v1/children/${childId}/tasks/today`, { headers })).json();
  const subjects = Object.fromEntries(
    [...today.today, ...today.done].map((item: { title: string; subject: string }) => [item.title, item.subject]),
  );
  expect(subjects).toMatchObject(Object.fromEntries(cases.map(([, title, subject]) => [title, subject])));
});
