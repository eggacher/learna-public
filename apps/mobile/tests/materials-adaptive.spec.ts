/**
 * S24 步 8：资料库与确认结果的主从（真实链路）。
 * 宽屏左列表原地换选，窄屏只看详情（列表在资料库首页）；
 * 资料通过真实上传接口造出来，解析由门禁 fake 抽取完成。
 */
import { test, expect, type APIRequestContext } from "@playwright/test";
import { loginViaUi } from "./helpers";

const gateway = process.env.EXPO_PUBLIC_API_BASE_URL ?? "http://localhost:3000";

async function registerChild(request: APIRequestContext) {
  const account = {
    username: `mat_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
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
    data: { nickname: "资料测试", gradeLevel: "GRADE_4" },
  });
  if (!childResponse.ok()) {
    throw new Error(`child ${childResponse.status()}: ${await childResponse.text()}`);
  }
  const child = (await childResponse.json()) as { childId: string };
  return { account, childId: child.childId, headers };
}

/** 上传一份文本资料，等解析出板块（DRAFT）再返回 materialId。 */
async function uploadMaterial(
  request: APIRequestContext,
  headers: Record<string, string>,
  childId: string,
  title: string,
  word: string,
): Promise<string> {
  const upload = await request.post(`${gateway}/api/v1/children/${childId}/materials`, {
    headers,
    multipart: {
      files: {
        name: `${title}.txt`,
        mimeType: "text/plain",
        buffer: Buffer.from(`Unit ${title}\n\n${word} 释义${title}\nquiet 安静的\nphoto 照片\n`, "utf8"),
      },
    },
  });
  if (!upload.ok()) {
    throw new Error(`upload ${upload.status()}: ${await upload.text()}`);
  }
  const created = (await upload.json()) as { materials: { id: string }[] };
  const materialId = created.materials[0]!.id;

  await expect
    .poll(
      async () => {
        const detail = await request.get(
          `${gateway}/api/v1/children/${childId}/materials/${materialId}`,
          { headers },
        );
        const body = (await detail.json()) as { status: string };
        return body.status;
      },
      { timeout: 60_000, intervals: [1000] },
    )
    .toBe("DRAFT");
  return materialId;
}


/** 取第一份资料的第一个单元 id：详情页要它才能打开。 */
async function firstSectionId(
  request: APIRequestContext,
  seeded: { headers: Record<string, string>; childId: string },
  materialId: string,
): Promise<string> {
  const detail = await request.get(
    `${gateway}/api/v1/children/${seeded.childId}/materials/${materialId}`,
    { headers: seeded.headers },
  );
  const body = (await detail.json()) as { sections: { id: string }[] };
  return body.sections[0]!.id;
}

test("资料库主从 > 宽屏左列表换选资料，窄屏不显示列表", async ({ page, request }) => {
  const seeded = await registerChild(request);
  // 替身抽取用首行做标题：两份内容必须不同，列表里才认得出换选的那份
  const first = await uploadMaterial(request, seeded.headers, seeded.childId, "1", "apple");
  const second = await uploadMaterial(request, seeded.headers, seeded.childId, "2", "banana");

  await loginViaUi(page, seeded.account);
  await page.goto(`/material-confirm?materialId=${first}`);

  // 详情先到（窄屏只有详情，宽屏右栏也是详情）
  await expect(page.getByText("确认解析结果", { exact: true })).toBeVisible({ timeout: 20_000 });
  const listTitle = page.getByRole("button", { name: /banana/ });
  const viewport = page.viewportSize()!;

  if (viewport.width >= 840) {
    await expect(page.getByText("全部资料", { exact: true })).toBeVisible();
    await expect(listTitle).toBeVisible();
    await listTitle.click();
    // 原地换选：URL 变、详情跟着换，列表仍在
    await expect(page).toHaveURL(new RegExp(second));
    await expect(page.getByText("全部资料", { exact: true })).toBeVisible();

    // 单元详情同样是主从：进二级页后左列表还在（栈里上一页仍挂着，按 testID 取当前页）
    await page.getByRole("button", { name: /查看单元/ }).first().click();
    const sectionLayout = page.getByTestId("material-section-layout");
    await expect(sectionLayout.getByText("单元详情", { exact: true })).toBeVisible({ timeout: 20_000 });
    await expect(sectionLayout.getByText("全部资料", { exact: true })).toBeVisible();
  } else {
    await expect(listTitle).toBeHidden();
    await page.getByRole("button", { name: /查看单元/ }).first().click();
    const sectionLayout = page.getByTestId("material-section-layout");
    await expect(sectionLayout.getByText("单元详情", { exact: true })).toBeVisible({ timeout: 20_000 });
    await expect(sectionLayout.getByText("全部资料", { exact: true })).toBeHidden();
  }
});

test("资料库 > 录入资料在宽屏是右栏、窄屏是独立页", async ({ page, request }) => {
  const seeded = await registerChild(request);
  await uploadMaterial(request, seeded.headers, seeded.childId, "1", "apple");

  await loginViaUi(page, seeded.account);
  await page.goto("/materials");
  await page.getByRole("button", { name: "录入资料", exact: true }).click();

  const sourceLayout = page.getByTestId("material-source-layout");
  await expect(sourceLayout.getByText("把练习册、单词表、范文拍下来", { exact: false })).toBeVisible({ timeout: 20_000 });
  for (const name of ["拍照", "从相册选", "传文件"]) {
    await expect(sourceLayout.getByRole("button", { name, exact: true })).toBeVisible();
  }

  if ((page.viewportSize()?.width ?? 0) >= 840) {
    // 宽屏右栏：左列表还在，取消回资料库
    await expect(sourceLayout.getByText("全部资料", { exact: true })).toBeVisible();
  } else {
    await expect(sourceLayout.getByText("全部资料", { exact: true })).toBeHidden();
  }

  await sourceLayout.getByRole("button", { name: "取消", exact: true }).click();
  await expect(page.getByRole("button", { name: "录入资料", exact: true })).toBeVisible();
  await expect(page.getByTestId("material-source-layout")).toHaveCount(0);
});

test("资料库 > 单元详情宽屏右栏编辑条目，窄屏就地展开", async ({ page, request }) => {
  const seeded = await registerChild(request);
  /* 载荷带两个词，便于断言编辑前后的条目文本 */
  const materialId = await uploadMaterial(request, seeded.headers, seeded.childId, "1", "apple");

  await loginViaUi(page, seeded.account);
  await page.goto(`/material-section?materialId=${materialId}&sectionId=${await firstSectionId(request, seeded, materialId)}`);

  const layout = page.getByTestId("material-section-layout");
  await expect(layout.getByText("单元详情", { exact: true })).toBeVisible({ timeout: 20_000 });

  // 进编辑态：宽屏在右栏，窄屏就地展开
  await layout.getByRole("button", { name: /编辑条目/ }).first().click();
  const doneButton = layout.getByRole("button", { name: "完成", exact: true });
  await expect(doneButton).toBeVisible();

  const editorBox = await doneButton.boundingBox();
  const firstEntryBox = await layout.getByRole("button", { name: /编辑条目/ }).first().boundingBox();
  expect(editorBox).not.toBeNull();
  expect(firstEntryBox).not.toBeNull();

  if ((page.viewportSize()?.width ?? 0) >= 840) {
    // 宽屏：编辑器在右栏，与左侧条目列表并排
    expect(editorBox!.x).toBeGreaterThan(firstEntryBox!.x + 200);
  } else {
    // 窄屏：编辑器就地展开在条目下面，横向位置与列表一致
    expect(Math.abs(editorBox!.x - firstEntryBox!.x)).toBeLessThan(120);
  }

  await layout.getByRole("button", { name: "完成", exact: true }).click();
  await expect(layout.getByText("完成", { exact: true })).toBeHidden();
});
