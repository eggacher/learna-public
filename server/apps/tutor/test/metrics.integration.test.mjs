/** 验证隔离门禁栈真实服务暴露指标且网关业务入口不公开指标。 */
import { describe, expect, it } from 'vitest'

const ports = [3101, 3102, 3103, 3104, 3105, 3106, 3107, 3108, 3109]

describe('S21 指标端点', () => {
  it('九个业务服务和独立网关指标端口均可抓取', async () => {
    for (const port of ports) {
      await fetch(`http://localhost:${port}/healthz`)
      const response = await fetch(`http://localhost:${port}/metrics`)
      expect(response.status, `${port} 指标状态`).toBe(200)
      const text = await response.text()
      expect(text).toContain('process_cpu_user_seconds_total')
      expect(text).toContain('learna_http_requests_total')
    }
    const gatewayMetrics = await fetch('http://localhost:3199/metrics')
    expect(gatewayMetrics.status).toBe(200)
    expect(await gatewayMetrics.text()).toContain('process_cpu_user_seconds_total')
  })

  it('网关业务入口和代理路径不对外提供指标', async () => {
    for (const path of ['/metrics', '/api/v1/metrics']) {
      const response = await fetch(`http://localhost:3100${path}`)
      expect(response.status).toBe(404)
      expect(await response.text()).not.toContain('process_cpu_user_seconds_total')
    }
  })
})
