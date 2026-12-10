import { initErrorTracking, installProcessErrorMonitor, loadEnv } from '@server/http'
import { initLogger, logContextMiddleware, logger } from '@server/log'
import { metricsMiddleware } from '@server/metrics'

loadEnv()

async function bootstrap(): Promise<void> {
  const { NestFactory } = await import('@nestjs/core')
  const { AppModule } = await import('./app.module')
  const { ProblemExceptionFilter } = await import('@server/http')

  initLogger('mistake')
  initErrorTracking('mistake')
  installProcessErrorMonitor()
  const app = await NestFactory.create(AppModule)
  app.use(logContextMiddleware())
  app.use(metricsMiddleware())
  app.useGlobalFilters(new ProblemExceptionFilter())
  await app.listen(Number(process.env.MISTAKE_PORT ?? 3004))
  logger.info(`[mistake] listening on ${process.env.MISTAKE_PORT ?? 3004}`)
}

void bootstrap()
