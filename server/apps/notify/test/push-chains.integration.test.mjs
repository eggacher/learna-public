/**
 * S9 B 步：两条推送链路（拍板 #2、#3）。
 *
 * 断言四件事，缺一条这条链路就不算通：
 * 1. 事件到达 → outbox 写入，且**推送时刻**按拍板算对（复习 16:30、周报周一 08:00）；
 * 2. 到点下发 → 逐设备调用适配器、回执落库、SENT；
 * 3. 事件重投不重复推（kind+childId+targetDate 唯一）；
 * 4. 当日无题不推、无设备如实记 NO_ACTIVE_DEVICE；隐私上横幅与 extras 不带情绪信息。
 *
 * 领取用的是内部触发入口（不能等到 16:30）；为了让「到点」成立，用例把 scheduledFor
 * 改到过去——这是造前提，不是改判据（时刻算得对不对由第 1 条单独断言）。
 */
import { beforeAll, describe, expect, it } from 'vitest'
import {
  dispatchNow,
  makeAccount,
  makeChild,
  makeRegistrationId,
  notifyDb,
  publishDomainEvent,
  purgeStalePendingOutbox,
  readPushLog,
  registerDevice,
  waitForOutbox,
} from './support.mjs'

const REVIEW_EVENT = 'review.daily-plan-created.v1'
const WEEKLY_EVENT = 'insight.weekly-report-generated.v1'

describe('S9 复习提醒链路', () => {
  beforeAll(async () => {
    await purgeStalePendingOutbox()
  })

  it('事件到达写 outbox，推送时刻是计划日 16:30（Asia/Shanghai）', async () => {
    const token = await makeAccount()
    const childId = await makeChild(token, '小复')
    const planDate = '2026-11-10'

    await publishDomainEvent(REVIEW_EVENT, { childId, planDate, plannedCount: 3, version: 1 })

    const row = await waitForOutbox((item) => item.childId === childId)
    expect(row.kind).toBe('REVIEW_REMINDER')
    expect(row.status).toBe('PENDING')
    expect(row.targetDate).toBe(planDate)
    // 16:30 +08:00 = 08:30Z
    expect(row.scheduledFor.toISOString()).toBe('2026-11-10T08:30:00.000Z')
    expect(row.payload.alert).toBe('今天有 3 道复习题等着你')
    expect(row.payload.extras.route).toBe('/(tabs)/mistakes')
    expect(row.payload.extras.kind).toBe('REVIEW_REMINDER')
    expect(row.payload.extras.childId).toBe(childId)
    // 推送时刻断言完后把这行搬到未来：锢定日期随真实时间流逝会变成
    // 「到期待发」，污染后续用例 dispatchNow 的 noDevice 计数（2026-11-13 踩过）。
    await notifyDb.notificationOutbox.update({
      where: { outboxId: row.outboxId },
      data: { scheduledFor: new Date('2030-01-01T00:00:00.000Z') },
    })
  })

  it('当日 0 题不写 outbox（不打扰）', async () => {
    const token = await makeAccount()
    const childId = await makeChild(token, '小零')

    await publishDomainEvent(REVIEW_EVENT, { childId, planDate: '2026-11-11', plannedCount: 0, version: 1 })
    // 消费是异步的：先等一小会儿，再确认确实没有行
    await new Promise((resolve) => setTimeout(resolve, 3000))
    const rows = await notifyDb.notificationOutbox.findMany({ where: { childId } })
    expect(rows).toHaveLength(0)
  })

  it('到点下发：逐设备推送、回执落库为 SENT，推送记录里有横幅与路由', async () => {
    const token = await makeAccount()
    const childId = await makeChild(token, '小发')
    const registrationId = makeRegistrationId()
    const registration = await registerDevice(token, registrationId)
    expect(registration.status).toBe(201)

    const planDate = '2026-11-12'
    await publishDomainEvent(REVIEW_EVENT, { childId, planDate, plannedCount: 2, version: 1 })
    const row = await waitForOutbox((item) => item.childId === childId)

    // 造「已到点」：把计划时刻挪到过去（时刻算得对不对由上面第一条用例断言）
    await notifyDb.notificationOutbox.update({
      where: { outboxId: row.outboxId },
      data: { scheduledFor: new Date(Date.now() - 60_000) },
    })

    const dispatched = await dispatchNow('REVIEW_REMINDER')
    expect(dispatched.status).toBe(200)
    expect(dispatched.body.sent).toBe(1)

    const sent = await notifyDb.notificationOutbox.findUnique({ where: { outboxId: row.outboxId } })
    expect(sent.status).toBe('SENT')
    expect(sent.providerMessageId).toMatch(/^fake-/)
    expect(sent.sentAt).not.toBeNull()

    const pushes = await readPushLog()
    const pushed = pushes.filter((entry) => entry.extras.childId === childId)
    expect(pushed).toHaveLength(1)
    expect(pushed[0].registrationIds).toEqual([registrationId])
    expect(pushed[0].alert).toBe('今天有 2 道复习题等着你')
    expect(pushed[0].extras.route).toBe('/(tabs)/mistakes')
  })

  it('事件重投不重复推：同 kind+childId+日期只有一行', async () => {
    const token = await makeAccount()
    const childId = await makeChild(token, '小重')
    // 用未来日期造行：这里只验证去重语义，scheduledFor 落在过去会被
    // 并行窗口的 dispatchNow 当成到期行扫走，把计数打脏。
    const planDate = '2030-01-05'

    await publishDomainEvent(REVIEW_EVENT, { childId, planDate, plannedCount: 1, version: 1 })
    const first = await waitForOutbox((item) => item.childId === childId)
    // 同内容再投一次（eventId 不同 → 去重表拦不住，必须靠 outbox 唯一约束）
    await publishDomainEvent(REVIEW_EVENT, { childId, planDate, plannedCount: 1, version: 1 })
    await new Promise((resolve) => setTimeout(resolve, 3000))

    const rows = await notifyDb.notificationOutbox.findMany({
      where: { childId, targetDate: planDate },
    })
    expect(rows).toHaveLength(1)
    expect(rows[0].outboxId).toBe(first.outboxId)
    // 回归：重投的消费事务必须正常收口（consumedEvent 落库），
    // 不能因唯一约束冲突把事务拖崩（否则事件会被无限重投、每次都报错）
    const consumedCount = await notifyDb.consumedEvent.count({
      where: { eventType: REVIEW_EVENT, childId },
    })
    expect(consumedCount).toBe(2)
  })

  it('账号下没有设备：不重试，记 NO_ACTIVE_DEVICE 失败原因', async () => {
    const token = await makeAccount()
    const childId = await makeChild(token, '小空')

    await publishDomainEvent(REVIEW_EVENT, { childId, planDate: '2026-11-14', plannedCount: 1, version: 1 })
    const row = await waitForOutbox((item) => item.childId === childId)
    await notifyDb.notificationOutbox.update({
      where: { outboxId: row.outboxId },
      data: { scheduledFor: new Date(Date.now() - 60_000) },
    })

    const dispatched = await dispatchNow('REVIEW_REMINDER')
    expect(dispatched.body.noDevice).toBe(1)

    const failed = await notifyDb.notificationOutbox.findUnique({ where: { outboxId: row.outboxId } })
    expect(failed.status).toBe('FAILED')
    expect(failed.lastError).toBe('NO_ACTIVE_DEVICE')
  })
})

describe('S9 周报提醒链路', () => {
  beforeAll(async () => {
    await purgeStalePendingOutbox()
  })
  it('事件到达写 outbox，推送时刻是周报那周结束后的周一 08:00', async () => {
    const token = await makeAccount()
    const childId = await makeChild(token, '小明')
    const weekEnd = '2026-11-08' // 周日

    await publishDomainEvent(WEEKLY_EVENT, {
      reportId: '01M6REPORTAAAAAAAAAAAAAAAA',
      childId,
      weekRange: { weekStart: '2026-11-02', weekEnd },
      hasSevereEmotionAlert: false,
      version: 1,
    })

    const row = await waitForOutbox((item) => item.childId === childId)
    expect(row.kind).toBe('WEEKLY_REPORT')
    expect(row.targetDate).toBe(weekEnd)
    // 周一 08:00 +08:00 = 00:00Z
    expect(row.scheduledFor.toISOString()).toBe('2026-11-09T00:00:00.000Z')
    expect(row.payload.alert).toBe('小明的上周学习周报已生成')
    expect(row.payload.extras.route).toBe('/report')
  })

  it('横幅与 extras 不含情绪信息与孩子原话（重度情绪周报也一样）', async () => {
    const token = await makeAccount()
    const childId = await makeChild(token, '小红')

    await publishDomainEvent(WEEKLY_EVENT, {
      reportId: '01M6REPORTBBBBBBBBBBBBBBBB',
      childId,
      weekRange: { weekStart: '2026-11-02', weekEnd: '2026-11-15' },
      hasSevereEmotionAlert: true,
      version: 1,
    })

    const row = await waitForOutbox((item) => item.childId === childId)
    const payloadText = JSON.stringify(row.payload)
    // 情绪提示只在 App 周报页里看：锁屏横幅一个字都不提
    expect(payloadText).not.toContain('情绪')
    expect(payloadText).not.toContain('severeEmotion')
    expect(payloadText).not.toContain('hasSevereEmotionAlert')
    // extras 只有契约里那 5 个字段，没有夹带
    expect(Object.keys(row.payload.extras).sort()).toEqual(
      ['childId', 'childName', 'date', 'kind', 'route'].sort(),
    )
    expect(row.payload.alert).toBe('小红的上周学习周报已生成')
  })
})
