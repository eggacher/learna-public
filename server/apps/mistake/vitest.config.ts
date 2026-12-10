import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // 所有用例共享同一个 dev 服务里的分类/索引 worker 与同一个库：
    // 并行跑文件会互相抢单，结果不可复现（与 grading 同一理由）。
    fileParallelism: false,
    // 分类解耦成异步 worker 后，收录 → 分类 → 建索引要跨两轮轮询：
    // 默认 5s 超时会把「逻辑正确但链路更长」的用例误判成失败。
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
})
