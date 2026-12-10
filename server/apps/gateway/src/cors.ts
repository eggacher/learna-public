/**
 * CORS 中间件（S1 小步 C 补齐）：App 原生请求不受跨域限制，但 web 开发端
 * （expo web 8085）与 Playwright e2e 从浏览器跨域访问网关，需要预检与响应头。
 * 鉴权走 Bearer 令牌、无 Cookie，回显 Origin 即可；生产通过 CORS_ORIGINS 收紧白名单。
 */
import type { NextFunction, Request, RequestHandler, Response } from 'express'

export function corsMiddleware(): RequestHandler {
  const allowed = (process.env.CORS_ORIGINS ?? '*')
    .split(',')
    .map((origin) => origin.trim())
  const allowAll = allowed.includes('*')
  return (req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin
    if (origin && (allowAll || allowed.includes(origin))) {
      res.setHeader('Access-Control-Allow-Origin', origin)
      res.setHeader('Vary', 'Origin')
      // PUT 用于学情的人工修正时间（S33）；漏掉它会只在 web/e2e 里预检失败，原生端看不出来。
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS')
      res.setHeader('Access-Control-Allow-Headers', 'content-type, authorization, x-trace-id, idempotency-key')
      res.setHeader('Access-Control-Max-Age', '600')
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end()
      return
    }
    next()
  }
}
