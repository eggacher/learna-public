/** tutor 测试配置：保持日常 watch 产物与门禁测试隔离。 */
import { configDefaults, defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // watch 输出包含编译后的 spec，不能再次作为 CommonJS 测试运行。
    exclude: [...configDefaults.exclude, '**/dist-dev/**'],
    // 所有用例共享同一个 dev 服务里的回应 worker 与同一个库：
    // 并行跑文件会互相抢单，结果不可复现（与 grading/mistake 同一理由）。
    fileParallelism: false,
    // 发送消息 → worker 生成回应是异步的，默认 5s 超时会把「链路更长」误判成失败。
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
})
