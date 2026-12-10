import { initErrorTracking, installProcessErrorMonitor, loadEnv } from '@server/http'
import { initLogger, logContextMiddleware, logger } from '@server/log'
import { metricsMiddleware } from '@server/metrics'

loadEnv()

async function bootstrap(): Promise<void> {
  const { NestFactory } = await import('@nestjs/core')
  const { AppModule } = await import('./app.module')
  const { ProblemExceptionFilter } = await import('@server/http')

  initLogger('grading')
  initErrorTracking('grading')
  installProcessErrorMonitor()
  const app = await NestFactory.create(AppModule)
  app.use(logContextMiddleware())
  app.use(metricsMiddleware())
  app.useGlobalFilters(new ProblemExceptionFilter())
  await app.listen(Number(process.env.GRADING_PORT ?? 3003))
  logger.info(`[grading] listening on ${process.env.GRADING_PORT ?? 3003}`)
}

void bootstrap()
