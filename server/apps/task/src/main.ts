import { initErrorTracking, installProcessErrorMonitor, loadEnv } from '@server/http'
import { initLogger, logContextMiddleware, logger } from '@server/log'
import { metricsMiddleware } from '@server/metrics'

loadEnv()

async function bootstrap(): Promise<void> {
  const { NestFactory } = await import('@nestjs/core')
  const { AppModule } = await import('./app.module')
  const { ProblemExceptionFilter } = await import('@server/http')

  initLogger('task')
  initErrorTracking('task')
  installProcessErrorMonitor()
  const app = await NestFactory.create(AppModule)
  app.use(logContextMiddleware())
  app.use(metricsMiddleware())
  app.useGlobalFilters(new ProblemExceptionFilter())
  await app.listen(Number(process.env.TASK_PORT ?? 3002))
  logger.info(`[task] listening on ${process.env.TASK_PORT ?? 3002}`)
}

void bootstrap()
