/** Express 指标端点与请求计时；不读取原始 URL 或请求内容作为标签。 */
import { createServer } from 'node:http'
import { metricsContentType, recordHttp, renderMetrics } from './index'

interface MetricsRequest {
  method: string
  path: string
  originalUrl?: string
  route?: { path?: unknown }
}

interface MetricsResponse {
  statusCode: number
  headersSent: boolean
  once(event: 'finish' | 'close', callback: () => void): unknown
  setHeader(name: string, value: string): unknown
  end(body?: string): unknown
}

/** 代理网关没有 Nest 路由模板，因此用固定标签而不是带标识的请求路径。 */
function routeOf(request: MetricsRequest): string {
  const route = request.route?.path
  if (typeof route === 'string' && route.startsWith('/') && route.length <= 200) {
    return route
  }
  if (request.originalUrl?.startsWith('/api/v1/')) {
    return '/api/v1/*'
  }
  return '/unmatched'
}

export function metricsMiddleware(options: { exposeEndpoint?: boolean } = {}): (request: MetricsRequest, response: MetricsResponse, next: () => void) => void {
  return (request, response, next) => {
    if (options.exposeEndpoint !== false && request.method === 'GET' && request.path === '/metrics') {
      void renderMetrics().then((body) => {
        response.setHeader('Content-Type', metricsContentType())
        response.end(body)
      }).catch(() => {
        if (!response.headersSent) {
          response.statusCode = 503
          response.end()
        }
      })
      return
    }
    const started = process.hrtime.bigint()
    let recorded = false
    const record = (aborted: boolean): void => {
      if (recorded) {
        return
      }
      recorded = true
      recordHttp(request.method, routeOf(request), aborted ? 499 : response.statusCode, Number(process.hrtime.bigint() - started) / 1e9)
    }
    response.once('finish', () => record(false))
    response.once('close', () => record(true))
    next()
  }
}

/** 网关使用独立端口，避免业务入口的外部反向代理公开内部指标。 */
export function startMetricsServer(port: number): void {
  const server = createServer((request, response) => {
    if (request.method !== 'GET' || request.url !== '/metrics') {
      response.statusCode = 404
      response.end()
      return
    }
    void renderMetrics().then((body) => {
      response.setHeader('Content-Type', metricsContentType())
      response.end(body)
    }).catch(() => {
      response.statusCode = 503
      response.end()
    })
  })
  // 采集端口故障不能阻断业务进程启动。
  server.on('error', () => {
    process.emitWarning('监控端口不可用，业务继续运行')
  })
  server.listen(port, '0.0.0.0')
}
