import { initErrorTracking, installProcessErrorMonitor, loadEnv } from '@server/http'
import { initLogger, logContextMiddleware, logger } from '@server/log'
import { metricsMiddleware, startMetricsServer } from '@server/metrics'

loadEnv()

async function bootstrap(): Promise<void> {
  const { NestFactory } = await import('@nestjs/core')
  const { AppModule } = await import('./app.module')
  const { mountGatewayRouter } = await import('./proxy/gateway-router')
  const { corsMiddleware } = await import('./cors')

  initLogger('gateway')
  initErrorTracking('gateway')
  installProcessErrorMonitor()
  const app = await NestFactory.create(AppModule)
  app.use(logContextMiddleware())
  app.use(metricsMiddleware({ exposeEndpoint: false }))
  startMetricsServer(Number(process.env.GATEWAY_METRICS_PORT ?? 9464))
  const instance = app.getHttpAdapter().getInstance()
  // CORS 先于代理路由：浏览器预检 OPTIONS 不能落到下游服务
  instance.use(corsMiddleware())
  // /api/v1 转发与鉴权在 express 层完成（详见 gateway-router.ts 头注释）
  mountGatewayRouter(instance, {
    internalToken: process.env.INTERNAL_TOKEN ?? 'dev-internal-change-me',
    secret: process.env.JWT_SECRET ?? 'dev-secret-change-me',
    accountUrl: process.env.ACCOUNT_URL ?? 'http://localhost:3001',
    taskUrl: process.env.TASK_URL ?? 'http://localhost:3002',
    gradingUrl: process.env.GRADING_URL ?? 'http://localhost:3003',
    mistakeUrl: process.env.MISTAKE_URL ?? 'http://localhost:3004',
    reviewUrl: process.env.REVIEW_URL ?? 'http://localhost:3006',
    insightUrl: process.env.INSIGHT_URL ?? 'http://localhost:3007',
    tutorUrl: process.env.TUTOR_URL ?? 'http://localhost:3008',
    notifyUrl: process.env.NOTIFY_URL ?? 'http://localhost:3009',
    materialUrl: process.env.MATERIAL_URL ?? 'http://localhost:3010',
  })
  await app.listen(Number(process.env.GATEWAY_PORT ?? 3000))
  logger.info(`[gateway] listening on ${process.env.GATEWAY_PORT ?? 3000}`)
}

void bootstrap()
