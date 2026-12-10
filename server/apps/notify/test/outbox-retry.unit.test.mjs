/**
 * S9 B 步：失败重试语义（集成测试碰不到——推送替身不会失败，只能注入失败适配器）。
 *
 * 断言「退避重试到上限后落 FAILED + 告警」这条卡内要求：
 * - 前两次失败、第三次成功 → SENT，attempts=3；
 * - 三次全失败 → FAILED，lastError 是最后一次的失败原因，attempts=3（不是无限重试）；
 * - 无可用设备 → 不重试（重试也变不出设备），直接 FAILED/NO_ACTIVE_DEVICE。
 *
 * 用 OutboxService 直接构造（纯构造函数，不启 Nest），以免为了一个重试分支起整套服务。
 */
import { beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@server/http'
import { OutboxService } from '../dist/notify/outbox.service.js'
import { PrismaClient } from '../dist/generated/client/index.js'
import { loadEnv } from '@server/http'

process.env.NOTIFY_MAX_ATTEMPTS = '3'
process.env.NOTIFY_RETRY_BACKOFF_MS = '1'

/**
 * 惰性构造：PrismaClient 在构造时就要读 `NOTIFY_DATABASE_URL`，
 * 而 loadEnv() 在 beforeAll 里才执行。顶层直接 new 会在没导出 env 的环境下炸掉，
 * 之前单独跑能过只是因为 shell 里恰好导出了 .env。
 */
let prisma

/** 造一条已到点的 outbox 行（跳过事件消费，直击下发与重试）。 */
async function seedOutbox({ accountId, childId, kind = 'REVIEW_REMINDER' }) {
  return prisma.notificationOutbox.create({
    data: {
      outboxId: newId(),
      accountId,
      childId,
      kind,
      targetDate: '2026-12-01',
      scheduledFor: new Date(Date.now() - 60_000),
      payload: {
        alert: '今天有 1 道复习题等着你',
        extras: {
          kind,
          childId,
          childName: '重试测试',
          route: '/(tabs)/mistakes',
          date: '2026-12-01',
        },
      },
    },
  })
}

/** 失败 N 次之后成功的适配器；记录每次调用，便于断言退避次数。 */
function transportFailingFirst(failTimes) {
  const calls = []
  return {
    calls,
    async send(message) {
      calls.push(message)
      if (calls.length <= failTimes) {
        return { ok: false, providerMessageId: null, error: `SYNTHETIC_FAIL_${calls.length}` }
      }
      return { ok: true, providerMessageId: `stub-${calls.length}`, error: null }
    },
  }
}

beforeAll(async () => {
  loadEnv()
  prisma = new PrismaClient()
  await prisma.$connect()
})

describe('S9 outbox 重试语义', () => {
  it('两次失败后成功：落 SENT，attempts=3，providerMessageId 是成功那次', async () => {
    const transport = transportFailingFirst(2)
    const service = new OutboxService(prisma, transport)
    const suffix = newId()
    const row = await seedOutbox({ accountId: `acc-${suffix}`, childId: `child-${suffix}` })
    await prisma.deviceRegistration.create({
      data: {
        deviceId: `device-${suffix}`,
        registrationId: `reg-${suffix}`,
        accountId: row.accountId,
        platform: 'ANDROID',
        lastSeenAt: new Date(),
      },
    })

    const summary = await service.dispatchDue('REVIEW_REMINDER')
    expect(summary.sent).toBe(1)
    expect(transport.calls).toHaveLength(3)

    const saved = await prisma.notificationOutbox.findUnique({ where: { outboxId: row.outboxId } })
    expect(saved.status).toBe('SENT')
    expect(saved.attempts).toBe(3)
    expect(saved.providerMessageId).toBe('stub-3')
    expect(saved.lastError).toBeNull()
  })

  it('连续三次失败：落 FAILED，attempts=3，不再无限重试', async () => {
    const transport = transportFailingFirst(99)
    const service = new OutboxService(prisma, transport)
    const suffix = newId()
    const row = await seedOutbox({ accountId: `acc-${suffix}`, childId: `child-${suffix}` })
    await prisma.deviceRegistration.create({
      data: {
        deviceId: `device-${suffix}`,
        registrationId: `reg-${suffix}`,
        accountId: row.accountId,
        platform: 'IOS',
        lastSeenAt: new Date(),
      },
    })

    const summary = await service.dispatchDue('REVIEW_REMINDER')
    expect(summary.failed).toBe(1)
    expect(transport.calls).toHaveLength(3)

    const saved = await prisma.notificationOutbox.findUnique({ where: { outboxId: row.outboxId } })
    expect(saved.status).toBe('FAILED')
    expect(saved.attempts).toBe(3)
    expect(saved.lastError).toBe('SYNTHETIC_FAIL_3')
  })

  it('无可用设备：一次都不调适配器，直接 FAILED/NO_ACTIVE_DEVICE', async () => {
    const transport = transportFailingFirst(0)
    const service = new OutboxService(prisma, transport)
    const suffix = newId()
    const row = await seedOutbox({ accountId: `acc-${suffix}`, childId: `child-${suffix}` })

    const summary = await service.dispatchDue('REVIEW_REMINDER')
    expect(summary.noDevice).toBe(1)
    expect(transport.calls).toHaveLength(0)

    const saved = await prisma.notificationOutbox.findUnique({ where: { outboxId: row.outboxId } })
    expect(saved.status).toBe('FAILED')
    expect(saved.lastError).toBe('NO_ACTIVE_DEVICE')
  })

  it('90 天未上报的设备被软删，之后不再给它推', async () => {
    const transport = transportFailingFirst(0)
    const service = new OutboxService(prisma, transport)
    const suffix = newId()
    const stale = await prisma.deviceRegistration.create({
      data: {
        deviceId: `device-stale-${suffix}`,
        registrationId: `reg-stale-${suffix}`,
        accountId: `acc-${suffix}`,
        platform: 'ANDROID',
        lastSeenAt: new Date(Date.now() - 120 * 24 * 60 * 60 * 1000),
      },
    })

    const removed = await service.unbindStaleDevices()
    expect(removed).toBeGreaterThanOrEqual(1)

    const saved = await prisma.deviceRegistration.findUnique({
      where: { registrationId: stale.registrationId },
    })
    expect(saved.unboundAt).not.toBeNull()
  })
})
