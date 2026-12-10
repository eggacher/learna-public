/** 全局前置：e2e 起真实后端（S1 拍板），不在线直接失败并给出起栈指引。 */
import type { FullConfig } from "@playwright/test";

const GATEWAY = process.env.EXPO_PUBLIC_API_BASE_URL ?? "http://localhost:3000";

export default async function globalSetup(_config: FullConfig): Promise<void> {
  const ok = await fetch(`${GATEWAY}/healthz`)
    .then((response) => response.ok)
    .catch(() => false);
  if (!ok) {
    throw new Error(
      `[e2e] 网关 ${GATEWAY} 不可达。真实后端测试需要先起栈：pnpm dev:infra && pnpm dev`,
    );
  }
}
