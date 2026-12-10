/**
 * 逐页截图（S24 尾巴）：默认跳过，只在 `PAGE_SHOTS=1` 时运行——
 * 它不改任何断言，只按「种子数据 + 全部路由」出一套双视口截图，供人工与原型对照。
 *
 *   PAGE_SHOTS=1 npx playwright test tests/page-shots.spec.ts
 *   SHOTS_DIR=/tmp/learna-shots PAGE_SHOTS=1 npx playwright test tests/page-shots.spec.ts
 */
import { test, type APIRequestContext } from "@playwright/test";
import { loginViaUi } from "./helpers";

const gateway = process.env.EXPO_PUBLIC_API_BASE_URL ?? "http://localhost:3000";
const shotsDir = process.env.SHOTS_DIR ?? "/tmp/learna-page-shots";

test.skip(process.env.PAGE_SHOTS !== "1", "逐页截图按需运行：PAGE_SHOTS=1");

async function seed(request: APIRequestContext) {
  const account = {
    username: `shot_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    password: "test-password-123",
  };
  const registered = await request.post(`${gateway}/api/v1/auth/register`, { data: account });
  const tokens = (await registered.json()) as { accessToken: string };
  const headers = { authorization: `Bearer ${tokens.accessToken}` };
  const child = (await (await request.post(`${gateway}/api/v1/children`, {
    headers,
    data: { nickname: "小禾", gradeLevel: "GRADE_4" },
  })).json()) as { childId: string };

  const material = await request.post(`${gateway}/api/v1/children/${child.childId}/materials`, {
    headers,
    multipart: {
      files: {
        name: "unit1.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("Unit 1 My friends\n\nfriend 朋友\nquiet 安静的\nphoto 照片\nhair 头发\n", "utf8"),
      },
    },
  });
  const materialId = ((await material.json()) as { materials: { id: string }[] }).materials[0]!.id;

  // 等替身抽取出草稿（门禁 fake 秒级完成）
  let sectionId = "";
  for (let round = 0; round < 60; round += 1) {
    const detail = await request.get(`${gateway}/api/v1/children/${child.childId}/materials/${materialId}`, { headers });
    const body = (await detail.json()) as { status: string; sections: { id: string }[] };
    if ((body.status === "DRAFT" || body.status === "CONFIRMED") && body.sections.length > 0) {
      sectionId = body.sections[0]!.id;
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }

  const task = (await (await request.post(`${gateway}/api/v1/children/${child.childId}/tasks`, {
    headers,
    data: { title: "数学练习册 第 12 页", subject: "MATH", estimatedMinutes: 20 },
  })).json()) as { taskId: string };

  const dictation = (await (await request.post(`${gateway}/api/v1/children/${child.childId}/tasks/dictation-tasks`, {
    headers,
    data: {
      materialId,
      materialTitle: "Unit 1 My friends",
      sectionId,
      sectionLabel: "Unit 1 My friends · 词语",
      kind: "WORD",
      words: [
        { entryId: "w1", word: "friend", meaning: "朋友" },
        { entryId: "w2", word: "quiet", meaning: "安静的" },
        { entryId: "w3", word: "photo", meaning: "照片" },
      ],
      standalone: true,
    },
  })).json()) as { taskId: string };

  return { account, materialId, sectionId, taskId: task.taskId, dictationId: dictation.taskId };
}

// 16 个路由 × 双视口，60s 默认超时不够
test.setTimeout(300_000);

test("逐页截图", async ({ page, request }, testInfo) => {
  const data = await seed(request);
  await loginViaUi(page, data.account);
  const routes: [string, string][] = [
    ["today", "/(tabs)"],
    ["chat", "/(tabs)/chat"],
    ["mistakes", "/(tabs)/mistakes"],
    ["insights", "/(tabs)/insights"],
    ["profile", "/(tabs)/profile"],
    ["check", "/check"],
    ["materials", "/materials"],
    ["material-confirm", `/material-confirm?materialId=${data.materialId}`],
    ["material-section", `/material-section?materialId=${data.materialId}&sectionId=${data.sectionId}`],
    ["material-source", "/material-source"],
    ["task-new", "/task/new"],
    ["task-detail", `/task/${data.taskId}`],
    ["task-photo", "/task/photo"],
    ["dictation", `/dictation/${data.dictationId}`],
    ["account", "/account"],
    ["register", "/register"],
  ];
  for (const [name, path] of routes) {
    await page.goto(path);
    await page.waitForTimeout(1800);
    await page.screenshot({ path: `${shotsDir}/${name}-${testInfo.project.name}.png`, fullPage: false });
  }
});
