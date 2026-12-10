import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // 所有用例共享同一个 grading schema 与同一个全局领取队列：
    // 并行跑文件会互相抢单、互相清理，结果不可复现，故串行执行。
    fileParallelism: false,
  },
})
