/**
 * 小书童辅导服务入口：端口 3008（3001–3004、3006、3007 已被占用）。
 * 错误统一 problem+json（D5），孩子数据接口只认网关注入的内部令牌。
 */
import { initErrorTracking, installProcessErrorMonitor, loadEnv } from '@server/http'
import { initLogger, logContextMiddleware, logger } from '@server/log'
import { metricsMiddleware } from '@server/metrics'

loadEnv()

async function bootstrap(): Promise<void> {
  const { NestFactory } = await import('@nestjs/core')
  const { AppModule } = await import('./app.module')
  const { ProblemExceptionFilter } = await import('@server/http')

  initLogger('tutor')
  initErrorTracking('tutor')
  installProcessErrorMonitor()
  const app = await NestFactory.create(AppModule)
  app.use(logContextMiddleware())
  app.use(metricsMiddleware())
  app.useGlobalFilters(new ProblemExceptionFilter())
  await app.listen(Number(process.env.TUTOR_PORT ?? 3008))
  logger.info(`[tutor] listening on ${process.env.TUTOR_PORT ?? 3008}`)
}

void bootstrap()
