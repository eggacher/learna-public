/**
 * 注册 task 服务的定时任务。
 * 单副本语义来自 libs/scheduler：多副本部署前需引入分布式锁（技术决策 D3 注记）。
 */
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common'
import { SCHEDULER, Scheduler } from '@server/scheduler'
import { TaskRollover } from './task-rollover.service'

@Injectable()
export class TaskScheduler implements OnModuleInit {
  constructor(
    @Inject(SCHEDULER) private readonly scheduler: Scheduler,
    private readonly rollover: TaskRollover,
  ) {}

  onModuleInit(): void {
    // 00:05 避开零点尖峰与 NTP 抖动（D7）；时区由 Scheduler 固定为 Asia/Shanghai。
    this.scheduler.register({
      name: 'task.daily-rollover',
      cronTime: '5 0 * * *',
      handler: async () => {
        await this.rollover.run()
      },
    })
  }
}
