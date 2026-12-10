/**
 * S26 追加需求 e2e（真实链路）：
 * 1. 解惑对话确认卡支持「打乱顺序」，只把勾选词带入听写任务并预设随机顺序；
 * 2. 中文听写确认词表时选「打乱顺序」，只打乱本次勾选词，纸笔播报与对答案沿用同一批词。
 */
import { test, expect, type APIRequestContext } from "@playwright/test";
import { loginViaUi } from "./helpers";

const gateway = process.env.EXPO_PUBLIC_API_BASE_URL ?? "http://localhost:3000";

const CN_WORDS = [
  { entryId: "cn1", word: "蜻蜓", meaning: "" },
  { entryId: "cn2", word: "蝴蝶", meaning: "" },
  { entryId: "cn3", word: "蚂蚱", meaning: "" },
  { entryId: "cn4", word: "榆树", meaning: "" },
];

async function createAccountAndChild(request: APIRequestContext, prefix: string) {
  const account = {
    username: `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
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
    data: { nickname: "S26听写", gradeLevel: "GRADE_4" },
  });
  if (!childResponse.ok()) {
    throw new Error(`child ${childResponse.status()}: ${await childResponse.text()}`);
  }
  const child = (await childResponse.json()) as { childId: string };
  return { account, childId: child.childId, headers };
}

async function seedConfirmedWords(
  request: APIRequestContext,
  headers: Record<string, string>,
  childId: string,
) {
  const upload = await request.post(`${gateway}/api/v1/children/${childId}/materials`, {
    headers,
    multipart: {
      files: {
        name: "Unit4.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("# Unit 4\nresponsible: 负责的\npollute: 污染\n", "utf8"),
      },
    },
  });
  expect(upload.ok()).toBe(true);
  const created = (await upload.json()) as { materials: { id: string }[] };
  const materialId = created.materials[0]!.id;

  let draft: { sections: { id: string; title: string; entries: unknown[] }[] } | null = null;
  await expect
    .poll(async () => {
      const detail = await request.get(`${gateway}/api/v1/children/${childId}/materials/${materialId}`, { headers });
      if (!detail.ok()) return "";
      const body = (await detail.json()) as { status: string; sections: { id: string; title: string; entries: unknown[] }[] };
      draft = body;
      return body.status;
    }, { timeout: 20000 })
    .toBe("DRAFT");

  const confirm = await request.post(`${gateway}/api/v1/children/${childId}/materials/${materialId}/confirm`, {
    headers,
    data: {
      title: "Unit 4 词汇",
      sections: draft!.sections,
    },
  });
  expect(confirm.ok()).toBe(true);
}

test("S26 对话确认卡 > 取消勾选并选择打乱顺序，带入听写页且只保留勾选词", async ({ page, request }) => {
  const { account, childId, headers } = await createAccountAndChild(request, "s26chat");
  await seedConfirmedWords(request, headers, childId);

  await loginViaUi(page, account);
  await page.getByRole("tab", { name: /解惑/ }).click();

  await page.getByPlaceholder("写下你的问题…").fill("听写 responsible 和 pollute");
  await page.getByRole("button", { name: "发送", exact: true }).click();

  await expect(page.getByText("确认要听写的词，再点开始")).toBeVisible({ timeout: 30000 });
  await page.getByRole("checkbox", { name: "听写词条：pollute" }).click();
  await page.getByRole("checkbox", { name: "打乱顺序" }).click();
  await page.getByRole("button", { name: "开始听写：已选 1 个词" }).click();

  await expect(page).toHaveURL(/\/dictation\/.+\?order=random/, { timeout: 15000 });
  await expect(page.getByText("responsible", { exact: true })).toBeVisible();
  await expect(page.getByText("pollute", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("checkbox", { name: "打乱顺序" })).toContainText("✓");
});

test("S26 中文听写 > 确认词表打乱顺序，只播勾选词并在对答案时沿用该批词", async ({ page, request }) => {
  const { account, childId, headers } = await createAccountAndChild(request, "s26cn");
  const created = await request.post(`${gateway}/api/v1/children/${childId}/tasks/dictation-tasks`, {
    headers,
    data: {
      materialId: "",
      materialTitle: "照片听写",
      sectionId: "photo:cn_e2e_1",
      sectionLabel: "这张照片里的 4 个词",
      kind: "WORD",
      words: CN_WORDS,
      standalone: true,
    },
  });
  expect(created.ok()).toBe(true);
  const { taskId } = (await created.json()) as { taskId: string };

  await loginViaUi(page, account);
  await page.goto(`/dictation/${taskId}`);

  await expect(page.getByText("蜻蜓", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "取消选择 蝴蝶" }).click();
  const shuffleCheckbox = page.getByRole("checkbox", { name: "打乱顺序" });
  await shuffleCheckbox.click();
  await expect(shuffleCheckbox).toContainText("✓");

  await page.getByRole("button", { name: "下一步 · 设置" }).click();
  await expect(page.getByText("中文听写：每个词念两遍，第二遍放慢")).toBeVisible();
  await expect(page.getByRole("button", { name: "随机" })).toBeVisible();
  await page.getByRole("button", { name: "开始听写", exact: true }).click();

  await expect(page.getByText("共 3 个 · 念中文词条")).toBeVisible({ timeout: 15000 });
  const nextButton = page.getByRole("button", { name: "写好了，下一个" });
  await nextButton.click();
  await nextButton.click();
  await nextButton.click();

  await page.getByRole("button", { name: "不了，直接看词表对答案" }).click();
  await expect(page.getByText("3 个词", { exact: true })).toBeVisible();
  await expect(page.getByText("蜻蜓", { exact: true })).toBeVisible();
  await expect(page.getByText("蚂蚱", { exact: true })).toBeVisible();
  await expect(page.getByText("榆树", { exact: true })).toBeVisible();
  await expect(page.getByText("蝴蝶", { exact: true })).toHaveCount(0);
});
