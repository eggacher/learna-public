import { defineConfig } from 'vitest/config'

/**
 * 复习服务集成测试共享同一个真实服务、同一个库与同一条 MQ：
 * 计划任务与事件消费都是异步的（等待轮询 250ms × 多轮），默认 5s 超时压不住。
 * 文件并行会让两个用例同时排同一批调度，结果不可复现，因此串行执行。
 */
export default defineConfig({
  test: {
    fileParallelism: false,
    testTimeout: 120_000,
    hookTimeout: 60_000,
  },
})
