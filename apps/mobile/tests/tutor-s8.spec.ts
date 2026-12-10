/**
 * S8 小书童 e2e（web）：走真实 gateway → tutor → worker，替身流水线给出确定文案。
 *
 * 覆盖 D 步前端可自动化的部分：
 * ① 解惑页从空态进入对话，孩子消息发得出去、回应轮询得到（AC-050 普通聊天）；
 * ② 先引导后解法：普通轮次只有引导，点了「还是不会」才展开完整解法（AC-030）；
 * ③ 刷新页面（≈换机恢复）后会话与消息能查回，并可从「以前的对话」续开（AC-050）；
 * ④ 网页端不录音时如实说明，而不是让录音失败（AC-041 的诚实提示面）。
 *
 * 真机走查（录音权限、按住说话、朗读）仍需人工，脚本只覆盖浏览器可断言的部分。
 */
import { expect, test, type Page } from "@playwright/test";
import { createChildViaUi, registerViaUi } from "./helpers";

/** 小书童消息渲染在 iframe（web）里：文案断言要进 frame；一条消息一个 frame。 */
function tutorFrames(page: Page) {
  return page.frameLocator('iframe[title="小书童消息"]');
}

/**
 * 打开「最近的对话」：宽屏（≥1200dp）历史栏常驻，页头没有开关；
 * 其余窗口点页头那个「以前的对话」按钮展开（无障碍名称沿用旧写法）。
 */
async function openSessionHistory(page: Page) {
  const entry = page.getByRole("button", { name: "以前的对话" });
  if ((await entry.count()) > 0) {
    await entry.click();
  }
}

test.describe("S8 小书童辅导", () => {
  test("AC-050 解惑页从空态开始真实对话，回应经轮询落屏", async ({ page }) => {
    await registerViaUi(page);
    await createChildViaUi(page, "小书童e2e");

    await page.getByRole("tab", { name: /解惑/ }).click();
    await expect(page.getByText("今天，哪里卡住了？")).toBeVisible();

    await page.getByPlaceholder("写下你的问题…").fill("这道题我不知道怎么下手");
    await page.getByRole("button", { name: "发送", exact: true }).click();

    // 孩子消息在服务端落库后回显（不是本地乐观假消息）
    await expect(page.getByText("这道题我不知道怎么下手", { exact: true })).toBeVisible();
    // 回应由 worker 生成、前端轮询取回：出现引导式提问而不是答案
    await expect(tutorFrames(page).getByText(/先别急着/)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("button", { name: "还是不会，看完整解法" })).toBeVisible();
  });

  test("AC-030 只有点了「还是不会」才给完整解法", async ({ page }) => {
    await registerViaUi(page);
    await createChildViaUi(page, "小书童e2e");

    await page.getByRole("tab", { name: /解惑/ }).click();
    await page.getByPlaceholder("写下你的问题…").fill("这道题我不知道怎么下手");
    await page.getByRole("button", { name: "发送", exact: true }).click();

    const stillStuck = page.getByRole("button", { name: "还是不会，看完整解法" });
    await expect(stillStuck).toBeVisible({ timeout: 30_000 });
    // 引导轮次不该已经给出完整解法
    await expect(page.getByRole("button", { name: "再看完整解法" })).toHaveCount(0);

    await stillStuck.click();
    // 孩子已经明确要了解法：直接展开，按钮变成「收起完整解法」（真机走查后改）
    await expect(page.getByRole("button", { name: "收起完整解法" })).toBeVisible({ timeout: 30_000 });
    // 完整解法是最后一条消息里的第二个 frame（第一条是承接语）
    await expect(tutorFrames(page).last().getByRole("heading", { name: "完整解法" })).toBeVisible({ timeout: 30_000 });
    // 可以收回：孩子想自己再试一遍时不要一直摊着
    await page.getByRole("button", { name: "收起完整解法" }).click();
    await expect(page.getByRole("button", { name: "再看完整解法" })).toBeVisible();
  });

  test("AC-050 刷新后会话与消息可查回，并能从「以前的对话」续开", async ({ page }) => {
    await registerViaUi(page);
    await createChildViaUi(page, "小书童e2e");

    await page.getByRole("tab", { name: /解惑/ }).click();
    await page.getByPlaceholder("写下你的问题…").fill("帮我看看今天的任务");
    await page.getByRole("button", { name: "发送", exact: true }).click();
    await expect(tutorFrames(page).getByText(/先别急着/)).toBeVisible({ timeout: 30_000 });

    // 刷新 ≈ 换机重登：消息不在本地，只能从服务端查回
    await page.reload();
    await page.getByRole("tab", { name: /解惑/ }).click();
    await openSessionHistory(page);
    const previous = page.getByRole("button", { name: /继续对话：/ }).first();
    await expect(previous).toBeVisible({ timeout: 30_000 });
    await previous.click();

    // 宽屏历史栏也显示这句标题，断言限定在对话区。
    await expect(page.getByLabel("解惑对话").getByText("帮我看看今天的任务", { exact: true })).toBeVisible({ timeout: 30_000 });
  });

  test("AC-050 新对话隔离上下文，旧对话可从历史续开", async ({ page }) => {
    await registerViaUi(page);
    await createChildViaUi(page, "新对话验收");
    await page.getByRole("tab", { name: /解惑/ }).click();
    await page.getByPlaceholder("写下你的问题…").fill("第一道独立题目");
    await page.getByRole("button", { name: "发送", exact: true }).click();
    await expect(page.getByText("第一道独立题目", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "新对话", exact: true }).click();
    await expect(page.getByText("第一道独立题目", { exact: true })).toHaveCount(0);
    await openSessionHistory(page);
    await page.getByRole("button", { name: /继续对话：第一道独立题目/ }).click();
    await expect(page.getByText("第一道独立题目", { exact: true }).filter({ visible: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "新对话", exact: true })).toBeVisible();
  });

  test("AC-041 网页端不录音时如实说明，转写草稿不自动发送", async ({ page }) => {
    await registerViaUi(page);
    await createChildViaUi(page, "小书童e2e");

    await page.getByRole("tab", { name: /解惑/ }).click();
    await expect(page.getByText("网页版不支持录音，请在手机上按住说话，或直接打字。")).toBeVisible();
    // 空输入时显示语音入口而非发送键，不会自动发出消息。
    await expect(page.getByPlaceholder("写下你的问题…")).toBeEmpty();
    await expect(page.getByRole("button", { name: "发送", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "语音输入", exact: true })).toBeVisible();
  });
});

/**
 * BUG-003：流式半成品只画纯文本、不进 WebView；服务端结束时占位不许立刻消失。
 * 用路由桩构造三段时序，不依赖 worker 何时算完，避免用例随机器快慢变红。
 */
test("BUG-003 流式半成品不进 WebView，且服务端结束后占位不提前清空", async ({ page }) => {
  await registerViaUi(page);
  await createChildViaUi(page, "流式渲染");

  const sessionId = "sess_bug003";

  await page.route("**/api/v1/children/*/tutor/sessions", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    return route.fulfill({ json: { sessionId, type: "GENERAL_CHAT", reused: false } });
  });
  await page.route(`**/api/v1/children/*/tutor/sessions/${sessionId}`, (route) =>
    route.fulfill({ json: { sessionId, type: "GENERAL_CHAT", status: "OPEN", createdAt: "2026-12-02T00:00:00.000Z", lastMessageAt: "2026-12-02T00:00:00.000Z" } }),
  );

  const childMessage = {
    messageId: "01MSGTREAMCHILD0000000001",
    sessionId,
    role: "CHILD",
    text: "这道题我不知道怎么下手",
    imageId: null,
    imageUrl: null,
    stillStuck: false,
    createdAt: "2026-12-02T00:00:01.000Z",
  };
  // 半成品里故意留一个未闭合的公式片段：交给 WebView 会渲染出「有高度没文字」。
  const partialText = "先别急着算，看看题目给的 $\\frac{1}{";
  let assistantArrived = false;
  await page.route("**/api/v1/children/*/tutor/sessions/*/messages*", (route) => {
    if (route.request().method() !== "GET") return route.continue();
    return route.fulfill({
      json: {
        items: assistantArrived
          ? [childMessage, {
              messageId: "01MSGTREAMASSIST00000001",
              sessionId,
              role: "ASSISTANT",
              text: "先别急着算，看看题目给的条件。（完整回复）",
              imageId: null,
              imageUrl: null,
              stillStuck: false,
              createdAt: "2026-12-02T00:00:02.000Z",
            }]
          : [childMessage],
        previousCursor: null,
        replyStatus: assistantArrived ? null : "PROCESSING",
      },
    });
  });
  // 流：先给半成品，再给「已结束」帧（partial 为 null）——正式消息此时还没进列表。
  await page.route("**/api/v1/children/*/tutor/sessions/*/reply-stream", (route) =>
    route.fulfill({
      status: 200,
      headers: { "content-type": "text/event-stream" },
      body:
        `data: ${JSON.stringify({ messageId: childMessage.messageId, partial: { text: partialText, fullSolution: "" }, replyStatus: "PROCESSING" })}\n\n` +
        `data: ${JSON.stringify({ messageId: childMessage.messageId, partial: null, replyStatus: null })}\n\n`,
    }),
  );

  await page.goto("/");
  await page.getByRole("tab", { name: /解惑/ }).click();

  // ① 半成品以纯文本出现（不进 iframe），且带着未闭合公式也不消失。
  await expect(page.getByText(partialText, { exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("正在写…", { exact: true })).toBeVisible();
  // 同一段文字不该出现在任何消息 iframe 里（说明走的是纯文本分支）。
  await expect(tutorFrames(page).getByText(partialText, { exact: true })).toHaveCount(0);

  // ② 服务端已发「结束」帧但正式消息还没到：占位必须留在原地，不能闪成空白。
  await page.waitForTimeout(1200);
  await expect(page.getByText(partialText, { exact: true })).toBeVisible();

  // ③ 正式消息到位后，占位撤掉，由富文本接管。
  assistantArrived = true;
  await expect(tutorFrames(page).getByText(/完整回复/)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(partialText, { exact: true })).toHaveCount(0);
});
