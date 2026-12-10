/**
 * S13 报表单页（E 步）：Vite dev/preview 代理四个 internal 端点并在代理层注入
 * 内部令牌（令牌留在服务端侧 env，不进前端 bundle）——页面本身只读、无鉴权，
 * 部署口径是绑内网不暴露公网（拍板 2026-11-11），后期并入管理后台再上角色。
 */
import { defineConfig, type ProxyOptions } from 'vite'
import react from '@vitejs/plugin-react'

const internalToken = process.env.INTERNAL_TOKEN ?? 'dev-internal-change-me'

/** 代理配置：path 前缀剥掉 + 注入 x-internal-token。 */
function proxyFor(service: string, target: string): ProxyOptions {
  return {
    target,
    changeOrigin: true,
    rewrite: (path) => path.replace(`/${service}`, ''),
    configure: (proxy) => {
      proxy.on('proxyReq', (proxyReq) => {
        proxyReq.setHeader('x-internal-token', internalToken)
      })
    },
  }
}

/** path 前缀 → 服务端点：dev 与 preview 共用同一张代理表。 */
function proxyTable(): Record<string, ProxyOptions> {
  return {
    '/material': proxyFor('material', process.env.MATERIAL_URL ?? 'http://localhost:3010'),
    '/task': proxyFor('task', process.env.TASK_URL ?? 'http://localhost:3002'),
    '/tutor': proxyFor('tutor', process.env.TUTOR_URL ?? 'http://localhost:3008'),
  }
}

export default defineConfig({
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    port: 5175,
    proxy: proxyTable(),
  },
  preview: {
    host: '0.0.0.0',
    port: 5175,
    proxy: proxyTable(),
  },
})
