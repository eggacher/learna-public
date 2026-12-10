/**
 * S24 步 8：听写页七态的自适应排版（真实链路）。
 * 词表通过 API 建任务冻结进任务里，页面走真实登录与真实网关；
 * 纸笔拍照批改需要相机，这里覆盖选词→设置→倒计时→打字自测→交卷→成绩。
 */
import { test, expect, type APIRequestContext } from "@playwright/test";
import { loginViaUi } from "./helpers";

const gateway = process.env.EXPO_PUBLIC_API_BASE_URL ?? "http://localhost:3000";

const WORDS = [
  { entryId: "w1", word: "friend", meaning: "朋友" },
  { entryId: "w2", word: "quiet", meaning: "安静的" },
  { entryId: "w3", word: "photo", meaning: "照片" },
];

async function seedDictationTask(request: APIRequestContext) {
  const account = {
    username: `dict_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    password: "test-password-123",
  };
  const registered = await request.post(`${gateway}/api/v1/auth/register`, { data: account });
  if (!registered.ok()) {
    throw new Error(`register ${registered.status()}: ${await registered.text()}`);
  }
  const tokens = (await registered.json()) as { accessToken: string };
  const headers = { authorization: `Bearer ${tokens.accessToken}` };
  const childResponse = await request.post(`${gateway}/api/v1/children`, {
    headers,
    data: { nickname: "听写测试", gradeLevel: "GRADE_4" },
  });
  if (!childResponse.ok()) {
    throw new Error(`child ${childResponse.status()}: ${await childResponse.text()}`);
  }
  const child = (await childResponse.json()) as { childId: string };
  const created = await request.post(
    `${gateway}/api/v1/children/${child.childId}/tasks/dictation-tasks`,
    {
      headers,
      data: {
        materialId: "01JMATERIAL0000000000000000",
        materialTitle: "PEP 英语四上",
        sectionId: "01JSECTION00000000000000000",
        sectionLabel: "Unit 3 My friends · 词语",
        kind: "WORD",
        words: WORDS,
        standalone: true,
      },
    },
  );
  if (!created.ok()) {
    throw new Error(`dictation task ${created.status()}: ${await created.text()}`);
  }
  const task = (await created.json()) as { taskId: string };
  return { account, childId: child.childId, taskId: task.taskId };
}

test("听写 > 选词页按窗口形态排版，窄屏单栏宽屏两栏", async ({ page, request }) => {
  const seeded = await seedDictationTask(request);
  await loginViaUi(page, seeded.account);
  await page.goto(`/dictation/${seeded.taskId}`);

  await expect(page.getByText("friend", { exact: true })).toBeVisible();
  await expect(page.getByText("已选", { exact: true })).toBeVisible();

  const wordsPanel = await page.getByText("friend", { exact: true }).boundingBox();
  const summaryPanel = await page.getByText("已选", { exact: true }).boundingBox();
  expect(wordsPanel).not.toBeNull();
  expect(summaryPanel).not.toBeNull();
  const stacked = summaryPanel!.y > wordsPanel!.y + 200;
  const viewport = page.viewportSize()!;
  if (viewport.width >= 840) {
    expect(stacked, "宽屏应左右分栏").toBe(false);
    expect(summaryPanel!.x).toBeGreaterThan(wordsPanel!.x);
  } else {
    expect(stacked, "窄屏应上下堆叠").toBe(true);
  }
});

test("听写 > 打字自测交卷后出成绩，逐词回看标出错词", async ({ page, request }) => {
  const seeded = await seedDictationTask(request);
  await loginViaUi(page, seeded.account);
  await page.goto(`/dictation/${seeded.taskId}`);

  await page.getByRole("button", { name: "下一步 · 设置" }).click();
  await page.getByRole("button", { name: "打字自测", exact: true }).click();
  await page.getByRole("button", { name: "开始听写", exact: true }).click();

  // 倒计时三步各 900ms，之后进入打字态
  const input = page.getByLabel("听写拼写输入");
  await expect(input).toBeVisible({ timeout: 15000 });

  await input.fill("friend");
  await page.getByRole("button", { name: "下一个", exact: true }).click();
  await input.fill("quait");
  await page.getByRole("button", { name: "下一个", exact: true }).click();
  await input.fill("photo");
  await page.getByRole("button", { name: "交卷", exact: true }).click();

  await expect(page.getByText("2 / 3", { exact: false })).toBeVisible({ timeout: 15000 });
  await expect(page.getByText("1 个词需要再记一记")).toBeVisible();
  await expect(page.getByText("quait", { exact: true })).toBeVisible();
});
