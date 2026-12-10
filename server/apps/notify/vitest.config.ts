import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // 所有用例共享同一个 dev 服务与同一个库：并行跑文件会互相抢 outbox/设备行，
    // 结果不可复现（与 S8 tutor 同一理由）。
    fileParallelism: false,
    // 「事件到达 → 到点领取 → 推送 → 回执落库」是异步链路，默认 5s 会把链路更长误判成失败。
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
})
