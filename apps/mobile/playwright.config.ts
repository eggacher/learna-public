import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./tests",
  timeout: 60000,
  globalSetup: "./tests/global-setup.ts",
  use: {
    baseURL: "http://localhost:8085",
    channel: "chrome",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "phone", use: { viewport: { width: 390, height: 844 } } },
    { name: "tablet", use: { viewport: { width: 1280, height: 800 } } },
  ],
  webServer: {
    command:
      "EXPO_OFFLINE=1 EXPO_NO_DOTENV=1 npx expo start --web --port 8085 --clear",
    env: { EXPO_PUBLIC_API_BASE_URL: process.env.EXPO_PUBLIC_API_BASE_URL ?? "http://localhost:3000" },
    url: "http://localhost:8085",
    reuseExistingServer: !process.env.CI,
    timeout: 120000,
  },
});
