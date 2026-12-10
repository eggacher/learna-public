/**
 * 到点下发（S9 B 步）：两个 cron + 启动补偿。
 *
 * 时刻由 outbox 的 `scheduledFor` 决定（16:30 / 周一 08:00），cron 只负责「去领」：
 * - 每日 16:30 领复习提醒（拍板 #2），周一 08:00 领周报提醒（拍板 #3）；
 * - 每日 03:30 清理 90 天未上报的设备（拍板 #5）。
 *
 * **启动补偿**：cron 是进程内的，若进程恰在 16:30 停机，重启后不会自然补上。
 * 因此启动时领一次已到期未发的（同一套 `scheduledFor <= now` 判据，不会错发未来时刻的），
 * 这是「worker 重启可恢复」的落点。跨天则不补：昨天的复习提醒今天发出来已经没有意义。
 *
 * 单副本语义（D3、D7）：进程内 cron 串行，不引入分布式锁；多副本前必须补，见 @server/scheduler。
 */
import { logger } from '@server/log'
import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Inject,
  Injectable,
  Module,
  Post,
  type OnModuleInit,
} from '@nestjs/common'
import { ProblemError } from '@server/http'
import { SCHEDULER, type Scheduler } from '@server/scheduler'
import { PrismaModule } from '../prisma/prisma.module'
import { OutboxService } from './outbox.service'
import { NotifyEventsModule } from './events/notify-events.module'

/** 缺省时刻与 .env 注释一致；改 .env 不重启不生效（进程启动时读一次）。 */
const DEFAULT_REVIEW_CRON = '30 16 * * *'
const DEFAULT_WEEKLY_CRON = '0 8 * * 1'
const DEVICE_CLEANUP_CRON = '30 3 * * *'

@Injectable()
export class NotifyDispatchService implements OnModuleInit {
  constructor(
    @Inject(SCHEDULER) private readonly scheduler: Scheduler,
    private readonly outbox: OutboxService,
  ) {}

  onModuleInit(): void {
    this.scheduler.register({
      name: 'notify-review-reminder',
      cronTime: process.env.NOTIFY_REVIEW_PUSH_AT?.trim() || DEFAULT_REVIEW_CRON,
      handler: () => this.dispatch('REVIEW_REMINDER'),
    })
    this.scheduler.register({
      name: 'notify-weekly-report',
      cronTime: process.env.NOTIFY_WEEKLY_PUSH_AT?.trim() || DEFAULT_WEEKLY_CRON,
      handler: () => this.dispatch('WEEKLY_REPORT'),
    })
    this.scheduler.register({
      name: 'notify-device-cleanup',
      cronTime: DEVICE_CLEANUP_CRON,
      handler: async () => {
        const removed = await this.outbox.unbindStaleDevices()
        if (removed > 0) logger.info(`[notify] 清理 ${removed} 台 90 天未上报的设备`)
      },
    })

    // 启动补偿：不 await，避免拖慢启动；失败只记日志，cron 之后还会再领
    void this.outbox
      .dispatchDue('REVIEW_REMINDER')
      .then(() => this.outbox.dispatchDue('WEEKLY_REPORT'))
      .catch((error: unknown) => logger.error('[notify] startup catch-up failed', error))
  }

  private async dispatch(kind: 'REVIEW_REMINDER' | 'WEEKLY_REPORT'): Promise<void> {
    const summary = await this.outbox.dispatchDue(kind)
    if (summary.sent + summary.failed + summary.noDevice > 0) {
      logger.info(
        `[notify] ${kind} 领取完成：sent=${summary.sent} failed=${summary.failed} noDevice=${summary.noDevice}`,
      )
    }
  }
}

/**
 * 内部触发入口（只认内部令牌，不经网关）：测试要验「到点→逐设备下发」，
 * 不能等到 16:30；线上排障时手动补发也走这里。
 * 与 account 的 /internal 冒烟入口同一口径：内部令牌失效即 401，绝不暴露给 App。
 */
@Controller('internal/notify')
export class NotifyInternalController {
  constructor(private readonly outbox: OutboxService) {}

  @HttpCode(200)
  @Post('dispatch')
  async dispatch(
    @Body() body: Record<string, unknown>,
    @Headers('x-internal-token') internalToken: string | undefined,
  ) {
    const expected = process.env.INTERNAL_TOKEN ?? 'dev-internal-change-me'
    if (internalToken !== expected) {
      throw new ProblemError(401, 'NOTIFY_INTERNAL_UNAUTHORIZED', '内部令牌无效')
    }
    const kind = body.kind
    if (kind !== 'REVIEW_REMINDER' && kind !== 'WEEKLY_REPORT') {
      throw new ProblemError(400, 'NOTIFY_KIND_INVALID', '推送类型无效')
    }
    return this.outbox.dispatchDue(kind)
  }
}

@Module({
  imports: [PrismaModule, NotifyEventsModule],
  controllers: [NotifyInternalController],
  providers: [NotifyDispatchService],
  exports: [NotifyEventsModule],
})
export class NotifyDispatchModule {}
