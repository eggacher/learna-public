/**
 * 动画编排的单元测试（S34）：只剩自由页一道之后，编排器只管触发条件与档位——
 * shadow 档不给孩子留痕迹、道放弃时把原因分类与给孩子看的那句话原样带回。
 * 门禁栈只开 allowlist 档，shadow 的纪律走不到真实链路，所以在这里用替身道钉住。
 */
import { describe, expect, it } from 'vitest'
import type { TutorAnimationProgress } from '@learna/contracts'
import { AnimationPipeline } from './animation-pipeline'
import type { FreePageGate } from './freepage/create-lane-from-env'
import type { FreePageLanePort, FreePageResult } from './freepage/freepage-lane'

type ProgressReport = (progress: TutorAnimationProgress) => Promise<void>

/** 四档闸门的测试替身：只回答「跑不跑」「给不给孩子看」，两种档位都跑，区别只在给不给孩子看。 */
function gateOf(mode: 'shadow' | 'allowlist'): FreePageGate {
  return {
    mode,
    shouldRun: () => true,
    shouldAttach: () => mode !== 'shadow',
  }
}

/** 按给定结果作答的替身道：记下编排器交给它的进度回调，并真的报一步，才看得出回调有没有被转手。 */
function laneReturning(result: FreePageResult): { lane: FreePageLanePort; receivedReports: Array<ProgressReport | undefined> } {
  const receivedReports: Array<ProgressReport | undefined> = []
  return {
    receivedReports,
    lane: {
      generate: async (_problemText, report) => {
        receivedReports.push(report)
        await report?.({ steps: [{ key: 'SOLVE', status: 'RUNNING' }] })
        return result
      },
    },
  }
}

const READY_PAGE: FreePageResult = {
  ok: true,
  artifactId: 'art-1',
  title: '邮票数量变化',
  stageCount: 3,
  reused: false,
  llmCalls: 2,
  tokens: null,
  durationMs: 1,
}

describe('动画编排（S34 只剩自由页一道）', () => {
  it('S34 shadow 档只落产物：道照常跑，但拿不到进度回调，孩子侧和 off 档一致', async () => {
    const reported: TutorAnimationProgress[] = []
    const { lane, receivedReports } = laneReturning(READY_PAGE)
    const pipeline = new AnimationPipeline(lane, gateOf('shadow'))

    const result = await pipeline.generate('题面', async (progress) => {
      reported.push(progress)
    }, { childId: 'child-1' })

    expect(receivedReports[0]).toBeUndefined()
    expect(reported).toHaveLength(0)
    expect(result).toMatchObject({ status: 'ABANDONED', failReason: 'UNAVAILABLE' })
  })

  it('S34 出卡档：道的步骤表原样转给落库方', async () => {
    const reported: TutorAnimationProgress[] = []
    const { lane, receivedReports } = laneReturning(READY_PAGE)
    const pipeline = new AnimationPipeline(lane, gateOf('allowlist'))

    const result = await pipeline.generate('题面', async (progress) => {
      reported.push(progress)
    }, { childId: 'child-1' })

    expect(receivedReports[0]).toBeDefined()
    expect(reported).toEqual([{ steps: [{ key: 'SOLVE', status: 'RUNNING' }] }])
    expect(result).toMatchObject({ status: 'READY', artifactId: 'art-1' })
  })

  it('S34 道放弃：原因分类和给孩子看的那句话分开带回，不从文案里剥', async () => {
    const { lane } = laneReturning({
      ok: false,
      llmCalls: 1,
      reason: '这道题算不出结果：缺总脚数',
      failReason: 'UNSOLVABLE',
      failDetail: '缺总脚数',
    })
    const pipeline = new AnimationPipeline(lane, gateOf('allowlist'))

    const result = await pipeline.generate('题面', undefined, { childId: 'child-1' })

    expect(result).toMatchObject({ status: 'ABANDONED', failReason: 'UNSOLVABLE', failDetail: '缺总脚数' })
  })
})
