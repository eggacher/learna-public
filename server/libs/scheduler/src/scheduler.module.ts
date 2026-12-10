/**
 * 定时任务封装（D3/D7）：cron 一律 Asia/Shanghai 时区。
 * ⚠️ 单副本语义：调度器所在服务不可水平多副本（DDD §6.3 三个定时任务防重），
 * 多副本前需引入分布式锁——S3 首个真实使用者时再评估。
 */
import * as cron from 'node-cron'
import { Global, Module } from '@nestjs/common'
import { logger, runWithLogContext } from '@server/log'
import { recordCron, registerJob } from '@server/metrics'
import { reportCronError } from '@server/error-tracking'

export interface CronJobSpec {
  name: string
  /** 五字段 cron 表达式，按 Asia/Shanghai 解释 */
  cronTime: string
  handler: () => Promise<void> | void
}

export class Scheduler {
  private readonly jobs = new Map<string, cron.ScheduledTask>()

  register(spec: CronJobSpec): void {
    if (this.jobs.has(spec.name)) throw new Error(`Cron job already registered: ${spec.name}`)
    registerJob(spec.name)
    this.jobs.set(
      spec.name,
      cron.schedule(spec.cronTime, () => {
        void runWithLogContext({ traceId: `cron-${spec.name}` }, async () => {
          try {
            await spec.handler()
            recordCron(spec.name, 'ok')
          } catch (error) {
            recordCron(spec.name, 'error')
            reportCronError(spec.name)
            logger.error(`[scheduler] ${spec.name} failed`, error)
          }
        })
      }, { timezone: 'Asia/Shanghai' }),
    )
  }

  shutdown(): void {
    for (const job of this.jobs.values()) job.stop()
    this.jobs.clear()
  }
}

export const SCHEDULER = Symbol('SCHEDULER')

@Global()
@Module({
  providers: [{ provide: SCHEDULER, useValue: new Scheduler() }],
  exports: [SCHEDULER],
})
export class SchedulerModule {}
