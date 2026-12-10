/**
 * 待推送队列（S9 B 步）：事件消费时写入，到点由 cron 领取后逐设备下发。
 *
 * 三条纪律：
 * 1. **写 outbox 与消费事件同事务**、推送在事务外（D3 投递后处理纪律的镜像）——
 *    推送失败不该让事件回滚重投，重投也不该重复推（靠 kind+childId+targetDate 唯一）。
 * 2. **单副本领取**（D3、D7）：cron 在单进程内串行跑，因此不加分布式锁；
 *    真要水平扩容前必须补锁，见 @server/scheduler 的告警。
 * 3. 失败**不是**静默丢弃：退避重试到上限后落 FAILED 并打告警标记，口径同 S7 周报。
 */
import { Inject, Injectable } from '@nestjs/common'
import { logger } from '@server/log'
import { newId } from '@server/http'
import { Prisma } from '../generated/client'
import type { NotifyKind, NotifyPushExtras } from '@learna/contracts'
import { PrismaService } from '../prisma/prisma.module'
import { PUSH_TRANSPORT, type PushTransport } from './push/push-transport.port'

/** 一次领取最多处理多少条：够用，也不会让单次 cron 占用太久。 */
const CLAIM_LIMIT = 50

export interface OutboxEntry {
  accountId: string
  childId: string
  kind: NotifyKind
  targetDate: string
  scheduledFor: Date
  /** 到点要发的整条消息（文案 + extras）：消费时算好，领取时不再依赖事件上下文 */
  alert: string
  extras: NotifyPushExtras
}

export interface DispatchSummary {
  sent: number
  failed: number
  /** 没有任何未解绑设备：不重试，直接记失败原因便于排查 */
  noDevice: number
}

@Injectable()
export class OutboxService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(PUSH_TRANSPORT) private readonly transport: PushTransport,
  ) {}

  /**
   * 写入待推送（幂等）：同 kind+childId+targetDate 已有记录就什么都不做。
   * 事件重投时这一步安静返回，不会重复推（拍板 checklist「事件重投不重复推」）。
   *
   * `tx` 由消费侧传入：outbox 写入与 consumed 标记要在**同一个事务**里落地，
   * 否则「标记已消费但没写 outbox」会让这条提醒永久丢失。
   */
  async record(entry: OutboxEntry, tx?: Prisma.TransactionClient): Promise<{ created: boolean }> {
    const client = tx ?? this.prisma
    // 先查后插：Postgres 里唯一约束冲突会把整个事务标记为 aborted，
    // 「捕获得重复继续用同一事务写 consumedEvent」必然 25P02 把消费打崩——
    // 事件会无限重投、每次都炸（已真机复现）。查到已存在就直接安静返回，
    // 事务正常收口；并发漏检时由唯一约束兜底（回滚重投，第二轮查到即正常）。
    const existing = await client.notificationOutbox.findUnique({
      where: {
        kind_childId_targetDate: {
          kind: entry.kind,
          childId: entry.childId,
          targetDate: entry.targetDate,
        },
      },
      select: { outboxId: true },
    })
    if (existing) {
      return { created: false }
    }
    try {
      await client.notificationOutbox.create({
        data: {
          outboxId: newId(),
          accountId: entry.accountId,
          childId: entry.childId,
          kind: entry.kind,
          payload: toPayloadJson(entry.alert, entry.extras),
          scheduledFor: entry.scheduledFor,
          targetDate: entry.targetDate,
        },
      })
      return { created: true }
    } catch (error) {
      if (isDuplicateOutbox(error)) return { created: false }
      throw error
    }
  }

  /**
   * 到点领取并下发（单副本）。
   * 每条独立重试：失败按 NOTIFY_RETRY_BACKOFF_MS × 次数退避，到上限落 FAILED。
   * attempts 每轮都落库，进程中途被杀也能看出「试过几次」（重启后 PENDING 会再次被领取）。
   */
  async dispatchDue(kind: NotifyKind, now: Date = new Date()): Promise<DispatchSummary> {
    const rows = await this.prisma.notificationOutbox.findMany({
      where: { kind, status: 'PENDING', scheduledFor: { lte: now } },
      orderBy: { scheduledFor: 'asc' },
      take: CLAIM_LIMIT,
    })

    const summary: DispatchSummary = { sent: 0, failed: 0, noDevice: 0 }
    for (const row of rows) {
      const outcome = await this.dispatchOne(row)
      if (outcome === 'SENT') summary.sent += 1
      else if (outcome === 'NO_DEVICE') summary.noDevice += 1
      else summary.failed += 1
    }
    return summary
  }

  /** 90 天没上报过的设备视为失效（拍板 #5）：软删，之后不再给它推。 */
  async unbindStaleDevices(now: Date = new Date()): Promise<number> {
    const ttlDays = Number(process.env.NOTIFY_DEVICE_TTL_DAYS ?? 90)
    const cutoff = new Date(now.getTime() - ttlDays * 24 * 60 * 60 * 1000)
    const result = await this.prisma.deviceRegistration.updateMany({
      where: { unboundAt: null, lastSeenAt: { lt: cutoff } },
      data: { unboundAt: now },
    })
    return result.count
  }

  private async dispatchOne(row: DispatchRow): Promise<'SENT' | 'NO_DEVICE' | 'FAILED'> {
    const devices = await this.prisma.deviceRegistration.findMany({
      where: { accountId: row.accountId, unboundAt: null },
      select: { registrationId: true },
    })
    if (devices.length === 0) {
      // 没设备不是「暂时失败」：重试也不会变出设备。记下原因，等下次上报后新事件再推
      await this.prisma.notificationOutbox.update({
        where: { outboxId: row.outboxId },
        data: { status: 'FAILED', lastError: 'NO_ACTIVE_DEVICE' },
      })
      logger.error(`[notify] outbox ${row.outboxId} 无可用设备（account=${row.accountId}）`)
      return 'NO_DEVICE'
    }

    const message = readMessage(row.payload)
    const maxAttempts = Math.max(1, Number(process.env.NOTIFY_MAX_ATTEMPTS ?? 3))
    const backoffMs = Math.max(0, Number(process.env.NOTIFY_RETRY_BACKOFF_MS ?? 2000))
    let lastError = 'UNKNOWN'

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const result = await this.transport.send({
        registrationIds: devices.map((device) => device.registrationId),
        alert: message.alert,
        extras: message.extras,
      })
      if (result.ok) {
        await this.prisma.notificationOutbox.update({
          where: { outboxId: row.outboxId },
          data: {
            status: 'SENT',
            attempts: attempt,
            sentAt: new Date(),
            providerMessageId: result.providerMessageId,
            lastError: null,
          },
        })
        return 'SENT'
      }
      lastError = result.error ?? 'UNKNOWN'
      await this.prisma.notificationOutbox.update({
        where: { outboxId: row.outboxId },
        data: { attempts: attempt, lastError },
      })
      // 最后一次失败不必再等：直接落 FAILED
      if (attempt < maxAttempts && backoffMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, backoffMs * attempt))
      }
    }

    await this.prisma.notificationOutbox.update({
      where: { outboxId: row.outboxId },
      data: { status: 'FAILED', lastError },
    })
    // 告警口径同 S7 周报：失败要能被日志/监控看见，不静默丢
    logger.error(`[notify] outbox ${row.outboxId} 推送失败 ${maxAttempts} 次：${lastError}`)
    return 'FAILED'
  }
}

interface DispatchRow {
  outboxId: string
  accountId: string
  childId: string
  payload: Prisma.JsonValue
}

/**
 * 落库用的 JSON：显式逐字段构造，不靠 `as` 断言。
 * 顺带把「payload 里只允许这两样东西」变成代码事实——想加学习细节或情绪字段就必须改这里。
 */
function toPayloadJson(alert: string, extras: NotifyPushExtras): Prisma.InputJsonObject {
  return {
    alert,
    extras: {
      kind: extras.kind,
      childId: extras.childId,
      childName: extras.childName,
      route: extras.route,
      date: extras.date,
    },
  }
}

/** payload 是消费时写好的整条消息；形状不对说明数据被改坏，宁可报错不要瞎发。 */
function readMessage(payload: Prisma.JsonValue): { alert: string; extras: NotifyPushExtras } {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    throw new Error('outbox payload 形状异常')
  }
  const record = payload as Record<string, unknown>
  const alert = record.alert
  const extras = record.extras
  if (typeof alert !== 'string' || typeof extras !== 'object' || extras === null) {
    throw new Error('outbox payload 缺少 alert/extras')
  }
  return { alert, extras: extras as NotifyPushExtras }
}

function isDuplicateOutbox(error: unknown): boolean {
  const code = (error as { code?: string }).code
  if (code !== 'P2002') return false
  const target = (error as { meta?: { target?: unknown } }).meta?.target
  if (target === undefined) return true
  return Array.isArray(target) ? target.includes('targetDate') : String(target).includes('targetDate')
}
