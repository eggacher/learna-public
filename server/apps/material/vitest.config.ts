import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // 所有用例共享同一个 dev 服务里的解析 worker 与同一个库：
    // 并行跑文件会互相抢单，结果不可复现（与 mistake/grading 同一理由）。
    fileParallelism: false,
    // 解析是异步 worker（上传即触发 + 轮询兜底）：
    // 默认 5s 超时会把「逻辑正确但链路更长」的用例误判成失败。
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
})
