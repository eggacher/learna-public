import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// 评价报表单页：只读展示，开发期绑本机，不设生产部署目标。
export default defineConfig({
  plugins: [react()],
  server: { host: "127.0.0.1", port: 5188 },
});
