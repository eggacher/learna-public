/**
 * 对账编排的边界：上游取不到时「跳过」而不是「抹平」。
 *
 * 为什么用替身：真要制造「上游连不上」，得把 review/mistake 服务停掉或改端口，
 * 那会让同一次运行里的其他集成用例一起失败。编排逻辑本身不需要真服务。
 */
import { describe, expect, it } from 'vitest'
import type { PrismaClient } from '../src/generated/client/index.js'
import { InsightReconcileService } from '../src/insights/insight-reconcile.service'
import type { ProjectionService } from '../src/insights/projection.service'
import type { TruthClient } from '../src/insights/truth.client'

/** 本地档案：只有注册过的一个孩子。 */
function fakePrisma(childIds: string[]): PrismaClient {
  return {
    childRegistry: {
      findMany: async () => childIds.map((childId) => ({ childId })),
    },
  } as unknown as PrismaClient
}

/** 记录调用、不回真库的投影服务。 */
function recordingProjection() {
  const calls: string[] = []
  const service = {
    reconcile: async (childId: string) => {
      calls.push(childId)
      return {
        samplesCreated: 1,
        samplesInvalidated: 0,
        samplesExcluded: 0,
        samplesRestored: 0,
        mistakeRecords: 1,
        knowledgePoints: 1,
      }
    },
  } as unknown as ProjectionService
  return { service, calls }
}

const quietScheduler = { register: () => {} } as unknown as ConstructorParameters<typeof InsightReconcileService>[3]

describe('对账范围与上游故障', () => {
  it('上游孩子清单取不到时：只跑本地档案，并如实标记跳过，不抹平任何东西', async () => {
    const { service: projection, calls } = recordingProjection()
    const truth = {
      listChildrenWithAttempts: async () => null,
      listAttempts: async () => null,
      listMistakes: async () => null,
      listClassificationCorrections: async () => [],
    } as unknown as TruthClient

    const reconcile = new InsightReconcileService(fakePrisma(['child_local']), projection, truth, quietScheduler)
    const summary = await reconcile.run()

    expect(summary.skipped).toBe(1)
    expect(summary.children).toBe(0)
    // 取不到真相就没有任何写入：跳过与「这孩子什么都没有」必须分开
    expect(calls).toHaveLength(0)
  })

  it('范围 = 本地档案 ∪ 上游有作答的孩子（去重后逐个跑）', async () => {
    const { service: projection, calls } = recordingProjection()
    const truth = {
      // 上游多出一个没有本地档案的孩子：上线前就存在的孩子正是历史回补对象
      listChildrenWithAttempts: async () => ['child_local', 'child_orphan'],
      listAttempts: async () => [],
      listMistakes: async () => [],
      listClassificationCorrections: async () => [],
    } as unknown as TruthClient

    const reconcile = new InsightReconcileService(fakePrisma(['child_local']), projection, truth, quietScheduler)
    const summary = await reconcile.run()

    expect(calls.sort()).toEqual(['child_local', 'child_orphan'])
    expect(summary.children).toBe(2)
    expect(summary.skipped).toBe(0)
  })

  it('某个孩子的错题清单取不到：只跳过这一个，其他孩子照常收敛', async () => {
    const { service: projection, calls } = recordingProjection()
    const truth = {
      listChildrenWithAttempts: async () => ['child_a', 'child_b'],
      // child_a 的作答清单取不到（上游故障），child_b 正常
      listAttempts: async (childId: string) => (childId === 'child_a' ? null : []),
      listMistakes: async () => [],
      listClassificationCorrections: async () => [],
    } as unknown as TruthClient

    const reconcile = new InsightReconcileService(fakePrisma([]), projection, truth, quietScheduler)
    const summary = await reconcile.run()

    expect(calls).toEqual(['child_b'])
    expect(summary.skipped).toBe(1)
    expect(summary.children).toBe(1)
  })
})
