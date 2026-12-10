/**
 * 通知服务入口：端口 3009（3001–3004、3006–3008 已被占用）。
 * 错误统一 problem+json（D5）；App 侧接口只认网关透传的 JWT，推送全部由服务端内部链路发起。
 */
import { initErrorTracking, installProcessErrorMonitor, loadEnv } from '@server/http'
import { initLogger, logContextMiddleware, logger } from '@server/log'
import { metricsMiddleware } from '@server/metrics'

loadEnv()

async function bootstrap(): Promise<void> {
  const { NestFactory } = await import('@nestjs/core')
  const { AppModule } = await import('./app.module')
  const { ProblemExceptionFilter } = await import('@server/http')

  initLogger('notify')
  initErrorTracking('notify')
  installProcessErrorMonitor()
  const app = await NestFactory.create(AppModule)
  app.use(logContextMiddleware())
  app.use(metricsMiddleware())
  app.useGlobalFilters(new ProblemExceptionFilter())
  await app.listen(Number(process.env.NOTIFY_PORT ?? 3009))
  logger.info(`[notify] listening on ${process.env.NOTIFY_PORT ?? 3009}`)
}

void bootstrap()
