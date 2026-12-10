/**
 * C 小步：申诉/改判事件驱动的资格收敛与移出/恢复。
 *
 * 直接实例化 EligibilityService 并注入「记账用」总线，理由：
 * 这里要验证的是状态机与「发了哪个事件」，经 RabbitMQ 往返只会引入等待与不确定性；
 * MQ 订阅链路本身由 account 的 S0 用例和 D 小步真机流程覆盖。
 */
import { describe, expect, it } from 'vitest'
import { PrismaService } from '../dist/prisma/prisma.module.js'
import { EligibilityService } from '../dist/mistakes/eligibility.service.js'
import {
  createCollection,
  makeAccount,
  makeChild,
  mistakeDb,
  reportSource,
  request,
  seedGradingReport,
  waitForCollection,
} from './support.mjs'

/** 记账总线：记录事件类型与 payload，便于断言「发了什么、发了几次」。 */
function makeBus() {
  const published = []
  return {
    published,
    publish: async (envelope) => {
      published.push(envelope)
    },
    subscribe: async () => {},
  }
}

async function setup() {
  const token = await makeAccount('s5c')
  const childId = await makeChild(token, '申诉测试')
  const bus = makeBus()
  const prisma = new PrismaService()
  const service = new EligibilityService(prisma, bus)
  return { token, childId, bus, service, prisma }
}

/** 收录一题，返回 mistakeId 与来源键。 */
async function collectOne(token, childId, { question = '12 × 8 = ▢', studentAnswer = '86' } = {}) {
  const seed = await seedGradingReport(childId, [{ result: 'WRONG', question, studentAnswer }])
  const finished = await waitForCollection(
    token,
    childId,
    (await createCollection(token, childId, [reportSource(seed.reportId, seed.frameIds[0])])).body.collectionId,
  )
  expect(finished.items[0].status).toBe('COLLECTED')
  return { mistakeId: finished.items[0].mistakeId, reportId: seed.reportId, frameId: seed.frameIds[0] }
}

const appeal = (childId, ref, revision) => ({
  reportId: ref.reportId,
  childId,
  frameId: ref.frameId,
  appealId: 'apl_1',
  revision,
})

describe('来源资格：暂停与恢复', () => {
  it('暂停和恢复各自递增整题版本，使下游可识别乱序事件', async () => {
    const { token, childId, bus, service } = await setup()
    const ref = await collectOne(token, childId)
    await service.onAppealSubmitted(appeal(childId, ref, 2))
    await service.onAppealResolved({ ...appeal(childId, ref, 3), previousResult: 'WRONG', newResult: 'WRONG' })
    expect(bus.published).toHaveLength(2)
    expect(bus.published[1].payload.version).toBeGreaterThan(bus.published[0].payload.version)
  })

  it('申诉提交后来源暂停，整题资格变为 SUSPENDED 但仍是正式错题', async () => {
    const { token, childId, bus, service } = await setup()
    const ref = await collectOne(token, childId)

    expect(await service.onAppealSubmitted(appeal(childId, ref, 2))).toBe('APPLIED')

    const source = await mistakeDb.mistakeSource.findFirst({ where: { childId, reportId: ref.reportId } })
    expect(source.eligibility).toBe('SUSPENDED')

    const list = await request(`/children/${childId}/mistakes`, { token })
    expect(list.body.items).toHaveLength(1)
    expect(list.body.items[0].eligibility).toBe('SUSPENDED')

    const states = bus.published.map((item) => [item.eventType, item.payload.state, item.payload.mistakeEligibility])
    expect(states).toEqual([['mistake.mistake-source-eligibility-changed.v1', 'SUSPENDED', 'SUSPENDED']])
  })

  it('维持原判后恢复资格', async () => {
    const { token, childId, bus, service } = await setup()
    const ref = await collectOne(token, childId)
    await service.onAppealSubmitted(appeal(childId, ref, 2))
    bus.published.length = 0

    const result = await service.onAppealResolved({
      ...appeal(childId, ref, 3),
      previousResult: 'WRONG',
      newResult: 'WRONG',
    })
    expect(result).toBe('APPLIED')

    const list = await request(`/children/${childId}/mistakes`, { token })
    expect(list.body.items[0].eligibility).toBe('ACTIVE')
    expect(bus.published.map((item) => [item.payload.state, item.payload.mistakeEligibility])).toEqual([['ACTIVE', 'ACTIVE']])
  })

  it('待确认状态视为暂停，不作为有效证据', async () => {
    const { token, childId, service } = await setup()
    const ref = await collectOne(token, childId)
    await service.onAppealResolved({
      ...appeal(childId, ref, 2),
      previousResult: 'WRONG',
      newResult: 'UNDETERMINED',
    })
    const source = await mistakeDb.mistakeSource.findFirst({ where: { childId, reportId: ref.reportId } })
    expect(source.eligibility).toBe('SUSPENDED')
  })
})

describe('改判与移出', () => {
  it('改判正确后移出错题本，并发 removed 事件', async () => {
    const { token, childId, bus, service } = await setup()
    const ref = await collectOne(token, childId)
    bus.published.length = 0

    expect(await service.onOverturned(appeal(childId, ref, 2))).toBe('APPLIED')

    const entry = await mistakeDb.mistakeEntry.findUnique({ where: { id: ref.mistakeId } })
    expect(entry.status).toBe('REMOVED_BY_OVERTURNING')

    const list = await request(`/children/${childId}/mistakes`, { token })
    expect(list.body.items).toHaveLength(0)

    // 改判只发 removed，不发 eligibility-changed（REVOKED 不是可展示资格）
    expect(bus.published.map((item) => item.eventType)).toEqual([
      'mistake.mistake-removed-by-overturning.v1',
    ])
  })

  it('多来源时只撤销一个来源不整题移出', async () => {
    const { token, childId, service } = await setup()
    const first = await collectOne(token, childId, { question: '24 × 5 = ▢', studentAnswer: '100' })
    // 同题第二次拍摄：指向同一道错题
    const second = await seedGradingReport(childId, [
      { result: 'WRONG', question: '24×5=▢', studentAnswer: '110' },
    ])
    const dup = await waitForCollection(
      token,
      childId,
      (await createCollection(token, childId, [reportSource(second.reportId, second.frameIds[0])])).body
        .collectionId,
    )
    expect(dup.items[0].status).toBe('DUPLICATE')

    await service.onOverturned(appeal(childId, first, 2))

    const entry = await mistakeDb.mistakeEntry.findUnique({ where: { id: first.mistakeId } })
    expect(entry.status).toBe('ACTIVE')
    const list = await request(`/children/${childId}/mistakes`, { token })
    expect(list.body.items).toHaveLength(1)
    expect(list.body.items[0].eligibility).toBe('ACTIVE')
  })

  it('多来源时暂停一个来源，整题资格仍为 ACTIVE（S6 不暂停调度）', async () => {
    const { token, childId, bus, service } = await setup()
    const first = await collectOne(token, childId, { question: '24 × 5 = ▢', studentAnswer: '100' })
    // 同题第二次拍摄：同一道错题挂两个来源（拍板 1/5）
    const second = await seedGradingReport(childId, [
      { result: 'WRONG', question: '24×5=▢', studentAnswer: '110' },
    ])
    const dup = await waitForCollection(
      token,
      childId,
      (await createCollection(token, childId, [reportSource(second.reportId, second.frameIds[0])])).body
        .collectionId,
    )
    expect(dup.items[0].status).toBe('DUPLICATE')
    bus.published.length = 0

    await service.onAppealSubmitted(appeal(childId, first, 2))

    const source = await mistakeDb.mistakeSource.findFirst({ where: { childId, reportId: first.reportId } })
    expect(source.eligibility).toBe('SUSPENDED')
    // 拍板 2026-10-31：S6 只看 mistakeEligibility——一来源暂停、另一来源仍有效，整题照常复习
    expect(bus.published.map((item) => [item.payload.state, item.payload.mistakeEligibility])).toEqual([
      ['SUSPENDED', 'ACTIVE'],
    ])
  })

  it('全部来源撤销后才移出', async () => {
    const { token, childId, service } = await setup()
    const first = await collectOne(token, childId, { question: '36 ÷ 4 = ▢', studentAnswer: '8' })
    const second = await seedGradingReport(childId, [
      { result: 'WRONG', question: '36÷4=▢', studentAnswer: '9' },
    ])
    await waitForCollection(
      token,
      childId,
      (await createCollection(token, childId, [reportSource(second.reportId, second.frameIds[0])])).body
        .collectionId,
    )

    await service.onOverturned(appeal(childId, first, 2))
    expect((await mistakeDb.mistakeEntry.findUnique({ where: { id: first.mistakeId } })).status).toBe('ACTIVE')

    await service.onOverturned({
      reportId: second.reportId,
      childId,
      frameId: second.frameIds[0],
      appealId: 'apl_2',
      revision: 2,
    })
    expect((await mistakeDb.mistakeEntry.findUnique({ where: { id: first.mistakeId } })).status).toBe(
      'REMOVED_BY_OVERTURNING',
    )
  })
})

describe('移出后重新收录', () => {
  it('恢复同一 mistakeId', async () => {
    const { token, childId, service } = await setup()
    const ref = await collectOne(token, childId)
    await service.onOverturned(appeal(childId, ref, 2))

    // 孩子重新确认收录同一道题（新的一次拍摄）
    const again = await seedGradingReport(childId, [
      { result: 'WRONG', question: '12×8=▢', studentAnswer: '96' },
    ])
    const restored = await waitForCollection(
      token,
      childId,
      (await createCollection(token, childId, [reportSource(again.reportId, again.frameIds[0])])).body
        .collectionId,
    )

    expect(restored.items[0].status).toBe('COLLECTED')
    expect(restored.items[0].mistakeId).toBe(ref.mistakeId)

    const entry = await mistakeDb.mistakeEntry.findUnique({ where: { id: ref.mistakeId } })
    expect(entry.status).toBe('ACTIVE')
    // 发的是 restored 而不是 collected，由 mistake-writer 的单测断言（此处总线是服务进程内的真实总线）

    const list = await request(`/children/${childId}/mistakes`, { token })
    expect(list.body.items.map((item) => item.mistakeId)).toEqual([ref.mistakeId])
  })
})

describe('重复与乱序事件按 revision 收敛', () => {
  it('同一 revision 重复投递只应用一次', async () => {
    const { token, childId, bus, service } = await setup()
    const ref = await collectOne(token, childId)
    bus.published.length = 0

    expect(await service.onAppealSubmitted(appeal(childId, ref, 5))).toBe('APPLIED')
    expect(await service.onAppealSubmitted(appeal(childId, ref, 5))).toBe('IGNORED')
    expect(bus.published).toHaveLength(1)
  })

  it('旧 revision 迟到事件被丢弃', async () => {
    const { token, childId, bus, service } = await setup()
    const ref = await collectOne(token, childId)
    await service.onAppealResolved({
      ...appeal(childId, ref, 6),
      previousResult: 'WRONG',
      newResult: 'WRONG',
    })
    bus.published.length = 0

    // 申诉中（旧版本）迟到：不能把已恢复的来源再打回暂停
    expect(await service.onAppealSubmitted(appeal(childId, ref, 4))).toBe('STALE')
    const source = await mistakeDb.mistakeSource.findFirst({ where: { childId, reportId: ref.reportId } })
    expect(source.eligibility).toBe('ACTIVE')
    expect(bus.published).toHaveLength(0)
  })

  it('未收录过的题不因事件自动建错题', async () => {
    const { token, childId, bus, service } = await setup()
    const seed = await seedGradingReport(childId, [{ result: 'WRONG', question: '7 × 8 = ▢', studentAnswer: '54' }])
    const before = await mistakeDb.mistakeEntry.count({ where: { childId } })

    expect(await service.onOverturned(appeal(childId, seed, 2))).toBe('IGNORED')
    expect(await mistakeDb.mistakeEntry.count({ where: { childId } })).toBe(before)
    expect(bus.published).toHaveLength(0)

    const list = await request(`/children/${childId}/mistakes`, { token })
    expect(list.body.items).toHaveLength(0)
  })
})

describe('批改快照事件', () => {
  it('快照更新只同步已有来源，不新增错题', async () => {
    const { token, childId, service } = await setup()
    const ref = await collectOne(token, childId)
    const untouched = await seedGradingReport(childId, [
      { result: 'WRONG', question: '9 × 9 = ▢', studentAnswer: '80' },
    ])

    const outcomes = await service.onPhotoGraded({
      reportId: untouched.reportId,
      childId,
      subject: 'MATH',
      taskId: null,
      frames: [
        {
          frameId: untouched.frameIds[0],
          revision: 2,
          result: 'WRONG',
          question: '9 × 9 = ▢',
          studentAnswer: '80',
          explanation: '',
          errorReason: null,
          knowledgePointName: null,
        },
      ],
    })
    expect(outcomes).toEqual(['IGNORED'])
    expect(await mistakeDb.mistakeEntry.count({ where: { childId } })).toBe(1)
    // 已收录的这道题不受影响
    expect(
      (await mistakeDb.mistakeSource.findFirst({ where: { childId, reportId: ref.reportId } })).eligibility,
    ).toBe('ACTIVE')
  })

  it('快照改判为正确时撤销并移出', async () => {
    const { token, childId, service } = await setup()
    const ref = await collectOne(token, childId)

    const outcomes = await service.onPhotoGraded({
      reportId: ref.reportId,
      childId,
      subject: 'MATH',
      taskId: null,
      frames: [
        {
          frameId: ref.frameId,
          revision: 3,
          result: 'CORRECT',
          question: '12 × 8 = ▢',
          studentAnswer: '96',
          explanation: '',
          errorReason: null,
          knowledgePointName: null,
        },
      ],
    })
    expect(outcomes).toEqual(['APPLIED'])
    expect((await mistakeDb.mistakeEntry.findUnique({ where: { id: ref.mistakeId } })).status).toBe(
      'REMOVED_BY_OVERTURNING',
    )
  })

  it('改判后又重新判错，同题恢复', async () => {
    const { token, childId, service } = await setup()
    const ref = await collectOne(token, childId)
    const frame = { frameId: ref.frameId, question: '12 × 8 = ▢', studentAnswer: '96', explanation: '', errorReason: null, knowledgePointName: null }

    await service.onPhotoGraded({
      reportId: ref.reportId, childId, subject: 'MATH', taskId: null,
      frames: [{ ...frame, revision: 3, result: 'CORRECT' }],
    })
    await service.onPhotoGraded({
      reportId: ref.reportId, childId, subject: 'MATH', taskId: null,
      frames: [{ ...frame, revision: 4, result: 'WRONG' }],
    })

    const entry = await mistakeDb.mistakeEntry.findUnique({ where: { id: ref.mistakeId } })
    expect(entry.status).toBe('ACTIVE')
    const list = await request(`/children/${childId}/mistakes`, { token })
    expect(list.body.items).toHaveLength(1)
    expect(list.body.items[0].eligibility).toBe('ACTIVE')
  })
})

/**
 * 真实 MQ 链路：验证订阅注册、eventId 去重、payload 转型都对。
 * RabbitMQ 不可用时跳过（本地没起 docker 时不该让整套测试红）。
 */
describe('MQ 消费链路', () => {
  const waitFor = async (predicate, timeoutMs = 15_000) => {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      const value = await predicate()
      if (value) return value
      await new Promise((resolve) => setTimeout(resolve, 300))
    }
    return null
  }

  it('申诉事件经 MQ 到达并生效；同 eventId 重复投递只应用一次', async () => {
    const { token, childId } = await setup()
    const ref = await collectOne(token, childId)

    const { RabbitEventBus } = await import('../../../libs/bus/dist/rabbit-event-bus.js')
    const bus = new RabbitEventBus(process.env.RABBITMQ_URL ?? 'amqp://localhost:5672')
    const envelope = {
      eventId: `evt_${Date.now()}_${Math.random().toString(36).slice(2)}`,
      eventType: 'grading.appeal-submitted.v1',
      occurredAt: new Date().toISOString(),
      childId,
      actor: { type: 'CHILD', id: childId },
      traceId: 'trace-mq',
      payload: { reportId: ref.reportId, childId, frameId: ref.frameId, appealId: 'apl_mq', revision: 9 },
    }

    // 只有「连不上 MQ」才跳过；事件没送到或没生效必须让用例红掉。
    try {
      await bus.publish(envelope)
    } catch (error) {
      console.warn('[test] RabbitMQ 不可用，跳过 MQ 链路用例', error)
      await bus.close?.().catch(() => {})
      return
    }

    try {
      const suspended = await waitFor(async () => {
        const source = await mistakeDb.mistakeSource.findFirst({
          where: { childId, reportId: ref.reportId, frameId: ref.frameId },
        })
        return source?.eligibility === 'SUSPENDED' ? source : null
      })
      expect(suspended, 'MQ 未在超时内把事件送到 mistake 服务').not.toBeNull()

      // 同 eventId 再发一次：消费端按 eventId 去重，不重复累加资格版本
      const versionBefore = suspended.eligibilityVersion
      await bus.publish(envelope)
      await new Promise((resolve) => setTimeout(resolve, 1500))
      const after = await mistakeDb.mistakeSource.findFirst({ where: { id: suspended.id } })
      expect(after.eligibilityVersion).toBe(versionBefore)
      expect(await mistakeDb.consumedEvent.findUnique({ where: { eventId: envelope.eventId } })).not.toBeNull()
    } finally {
      await bus.close?.().catch(() => {})
    }
  }, 40_000)
})
