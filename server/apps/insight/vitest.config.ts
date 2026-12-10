import { defineConfig } from 'vitest/config'

/**
 * 学情服务集成测试共享同一个真实服务、同一个库与同一条 MQ：
 * 事件消费是异步的（轮询等待 200ms × 多轮），默认 5s 超时压不住。
 * 并行跑会让多个用例同时轮询同一批投影，失败信息难以定位，因此串行执行。
 */
export default defineConfig({
  test: {
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 30_000,
  },
})
