/**
 * S18 B 小步编排器单测：兜底梯顺序、预算止损、指纹缓存、回炉一轮。
 *
 * 用内存产物仓 + 受控替身直调编排器——这些分支在集成测试里要么造不出
 * （预算耗尽、裁判打回），要么代价高（等真实模型）。数学质量不在这里验
 * （模板快道与算核各有单测），这里只钉机械纪律。
 */
import { describe, expect, it } from 'vitest'
import type { AnimationArtifact } from '../src/generated/client'
import type { FreePageReadyPage } from '../src/animation/artifact-store'
import type { SceneScript, TutorAnimationProgress } from '@learna/contracts'
import { type AnimationAbandoned, AnimationPipeline, type AnimationGenerateResult } from '../src/animation/animation-pipeline'
import {

  type ArtifactClaim,
  type ArtifactStorePort,
} from '../src/animation/artifact-store'
import { createFakeExecutor } from '../src/animation/pipeline/providers/fake-executor'
import { createFakeJudge, type FakeJudgeOptions } from '../src/animation/pipeline/providers/fake-judge'
import { createFakePlanner, type FakePlannerOptions } from '../src/animation/pipeline/providers/fake-planner'
import type { ExecutedStage, ExecutorInput, ExecutorPort } from '../src/animation/pipeline/executor.port'
import type { JudgePort } from '../src/animation/pipeline/judge.port'
import type { PlannerPort } from '../src/animation/pipeline/planner.port'
import { simulateScene } from '../src/animation/scene-simulator'
import { GENERAL_PIECES_MODEL } from '../src/animation/general/pieces-scene'
import { createGeneralLane, type GeneralLanePort, type GeneralKind } from '../src/animation/general/general-lane'
import { type FreePageGate, type FreePageLanePort, type FreePageResult } from '../src/animation/freepage/freepage-lane'
import { createScriptedAsk, type Script, type ScriptedAsk } from './general-test-support'

/** 内存产物仓：状态机与 TTL 语义与正式实现一致，落盘换成收在内存里。 */
class MemoryArtifactStore implements ArtifactStorePort {
  readonly rows = new Map<string, AnimationArtifact>()

  async claimOrCreate(fingerprint: string, model: string): Promise<ArtifactClaim> {
    const existing = this.rows.get(fingerprint)
    if (existing) {
      if (existing.status === 'READY') return { kind: 'READY', artifact: existing }
      const stalled =
        existing.status === 'ABANDONED' ||
        (existing.status === 'GENERATING' && Date.now() - existing.updatedAt.getTime() > 5 * 60_000)
      if (!stalled) return { kind: 'IN_FLIGHT', artifact: existing }
      existing.status = 'GENERATING'
      existing.sceneScript = null
      return { kind: 'CLAIMED', artifact: existing }
    }
    const artifact = {
      artifactId: `art_${this.rows.size + 1}`,
      fingerprint,
      model,
      status: 'GENERATING',
      sceneScript: null,
      ossKey: null,
      verifyIssues: null,
      modelVersion: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    } as AnimationArtifact
    this.rows.set(fingerprint, artifact)
    return { kind: 'CLAIMED', artifact }
  }

  async markReady(artifactId: string, fingerprint: string, script: SceneScript, modelVersion: string): Promise<AnimationArtifact> {
    const artifact = this.rows.get(fingerprint)
    if (!artifact || artifact.artifactId !== artifactId) throw new Error('ARTIFACT_NOT_CLAIMED')
    artifact.status = 'READY'
    artifact.sceneScript = script as unknown as AnimationArtifact['sceneScript']
    artifact.ossKey = `animation/${fingerprint}.html`
    artifact.verifyIssues = null
    artifact.modelVersion = modelVersion
    return artifact
  }

  async markReadyFreePage(artifactId: string, fingerprint: string, snapshotHtml: string, page: FreePageReadyPage): Promise<AnimationArtifact> {
    const artifact = this.rows.get(fingerprint)
    if (!artifact || artifact.artifactId !== artifactId) throw new Error('ARTIFACT_NOT_CLAIMED')
    artifact.status = 'READY'
    artifact.pageSource = page.source
    artifact.pageMeta = { title: page.title, stageCount: page.stageCount, promptVersion: page.promptVersion } as AnimationArtifact['pageMeta']
    artifact.checkReport = page.checkReport as unknown as AnimationArtifact['checkReport']
    artifact.ossKey = `animation/${fingerprint}.html`
    artifact.verifyIssues = null
    artifact.modelVersion = page.modelVersion
    return artifact
  }

  async markAbandoned(artifactId: string, issues: string[]): Promise<void> {
    for (const artifact of this.rows.values()) {
      if (artifact.artifactId === artifactId) {
        artifact.status = 'ABANDONED'
        artifact.verifyIssues = issues as unknown as AnimationArtifact['verifyIssues']
      }
    }
  }

  async findReadyById(artifactId: string): Promise<AnimationArtifact | null> {
    for (const artifact of this.rows.values()) {
      if (artifact.artifactId === artifactId && artifact.status === 'READY') return artifact
    }
    return null
  }

  async findReadyByFingerprint(fingerprint: string): Promise<AnimationArtifact | null> {
    const artifact = this.rows.get(fingerprint)
    return artifact && artifact.status === 'READY' ? artifact : null
  }

  async signedUrl(): Promise<string | null> {
    return 'https://storage.test/signed'
  }
}

const CHICKEN_TEXT = '鸡兔同笼，共有 6 个头，20 只脚，鸡兔各有几只？'

function buildPipeline(options: { planner?: FakePlannerOptions; judge?: FakeJudgeOptions; executor?: ExecutorPort; store?: MemoryArtifactStore; general?: GeneralLanePort; freePage?: FreePageLanePort; freePageGate?: FreePageGate } = {}) {
  const store = options.store ?? new MemoryArtifactStore()
  const planner: PlannerPort = createFakePlanner(options.planner)
  const executor = options.executor ?? createFakeExecutor()
  const judge: JudgePort = createFakeJudge(options.judge)
  const pipeline = new AnimationPipeline(store, planner, executor, judge, options.general ?? null, options.freePage ?? null, options.freePageGate ?? null)
  return { pipeline, store, planner, executor, judge }
}

describe('S18 兜底梯', () => {
  it('鸡兔题走正则快道：READY、0 次 LLM、脚本过模拟器', async () => {
    const { pipeline, store } = buildPipeline()
    const result = await pipeline.generate(CHICKEN_TEXT)

    expect(result.status).toBe('READY')
    expect(result.llmCalls).toBe(0)
    const artifacts = [...store.rows.values()]
    expect(artifacts).toHaveLength(1)
    expect(artifacts[0].model).toBe('chicken-rabbit')
    const script = artifacts[0].sceneScript as unknown as SceneScript
    expect(script.meta.model).toBe('chicken-rabbit')
    expect(simulateScene(script).ok).toBe(true)
  })

  it('具体将军饮马题设不能被固定示例画布冒充', async () => {
    const { pipeline, store } = buildPipeline()
    const result = await pipeline.generate('将军饮马：A 与 B 在河两侧，A 离河 3 米，求最短路线')
    expect(result.status).toBe('ABANDONED')
    expect(result.reason).toContain('无法可靠映射')
    expect(store.rows.size).toBe(0)
  })

  it('自动道没有可绘制对象时不得发布空白卡片', async () => {
    const { pipeline, store } = buildPipeline()
    const result = await pipeline.generate('小明有 8 颗糖，分给同学后还剩 3 颗，分出去了几颗？')
    expect(result.status).toBe('ABANDONED')
    const artifact = [...store.rows.values()][0]
    expect(artifact.status).toBe('ABANDONED')
    expect(JSON.stringify(artifact.verifyIssues)).toContain('无可绘制对象')
  })

  it('Planner 否决：ABANDONED、不落产物行', async () => {
    const { pipeline, store } = buildPipeline({ planner: { alwaysReject: true } })
    const result = await pipeline.generate('什么是平行线？')

    expect(result.status).toBe('ABANDONED')
    expect(result.llmCalls).toBe(1)
    expect(result.reason).toContain('Planner 否决')
    expect(store.rows.size).toBe(0)
  })

  it('Planner 无法提供大纲：记录失败原因和已用调用次数', async () => {
    const store = new MemoryArtifactStore()
    const planner: PlannerPort = { async plan() { return null } }
    const pipeline = new AnimationPipeline(store, planner, createFakeExecutor(), createFakeJudge())

    const result = await pipeline.generate('讲讲分数裂项')

    expect(result.status).toBe('ABANDONED')
    expect(result.llmCalls).toBe(1)
    expect(result.reason).toContain('Planner 不可用或输出不合法')
  })

  it('多轮追问由规划器解析当前题面，不把展示请求作为题目', async () => {
    const store = new MemoryArtifactStore()
    const fakePlanner = createFakePlanner()
    const planner: PlannerPort = {
      async plan(input) {
        expect(input.conversation?.map((message) => message.text)).toEqual([
          '给我讲讲初一的裂解项法',
          '不是，是分数的那个裂解',
          '用视频来讲解把',
        ])
        const plan = await fakePlanner.plan({ problemText: input.problemText })
        return plan && { ...plan, resolvedProblemText: '分数计算中的裂项法' }
      },
    }
    const seenProblemTexts: string[] = []
    const fakeExecutor = createFakeExecutor()
    const executor: ExecutorPort = {
      async executeStage(input) {
        seenProblemTexts.push(input.problemText)
        return fakeExecutor.executeStage(input)
      },
    }
    const pipeline = new AnimationPipeline(store, planner, executor, createFakeJudge())
    const result = await pipeline.generate('用视频来讲解把', [
      { role: 'CHILD', text: '给我讲讲初一的裂解项法' },
      { role: 'CHILD', text: '不是，是分数的那个裂解' },
      { role: 'CHILD', text: '用视频来讲解把' },
    ])

    expect(result.status).toBe('ABANDONED')
    expect(seenProblemTexts.length).toBeGreaterThan(0)
    expect(seenProblemTexts.every((text) => text === '分数计算中的裂项法')).toBe(true)
  })

  it('没有具体题目时，裂项示例命中可绘制模板并标明示例', async () => {
    const store = new MemoryArtifactStore()
    const fakePlanner = createFakePlanner()
    const planner: PlannerPort = {
      async plan(input) {
        const plan = await fakePlanner.plan({ problemText: input.problemText })
        return plan && { ...plan, isExample: true, resolvedProblemText: '计算 1/(2×3) + 1/(3×4)' }
      },
    }
    const pipeline = new AnimationPipeline(store, planner, createFakeExecutor(), createFakeJudge())
    const result = await pipeline.generate('给我讲讲分数裂项')
    expect(result.status).toBe('READY')
    const script = [...store.rows.values()][0].sceneScript as unknown as SceneScript
    expect(script.meta.title).toContain('示例')
    expect(script.meta.problemText).toBe('示例：计算 1/(2×3) + 1/(3×4)')
    expect(script.figures.length).toBeGreaterThan(0)
  })

  it('没有具体题目时，模板快道的卡片标题也标明示例', async () => {
    const store = new MemoryArtifactStore()
    const fakePlanner = createFakePlanner()
    const planner: PlannerPort = {
      async plan() {
        const plan = await fakePlanner.plan({ problemText: CHICKEN_TEXT })
        return plan && { ...plan, isExample: true, resolvedProblemText: CHICKEN_TEXT }
      },
    }
    const pipeline = new AnimationPipeline(store, planner, createFakeExecutor(), createFakeJudge())
    const result = await pipeline.generate('讲讲鸡兔问题')
    expect(result.status).toBe('READY')
    const script = [...store.rows.values()][0].sceneScript as unknown as SceneScript
    expect(script.meta.title).toContain('示例')
    expect(script.meta.problemText).toBe(`示例：${CHICKEN_TEXT}`)
  })

  it('多轮题面无法解析时不生成错误动画', async () => {
    const { pipeline, store } = buildPipeline()
    const result = await pipeline.generate('用视频来讲解把', [
      { role: 'CHILD', text: '给我讲讲裂项' },
      { role: 'CHILD', text: '用视频来讲解把' },
    ])

    expect(result.status).toBe('ABANDONED')
    expect(result.reason).toContain('fake 不支持多轮题面解析')
    expect(store.rows.size).toBe(0)
  })

  it('非模板题走自动道：替身只有状态变量时不发布空卡', async () => {
    const { pipeline, store } = buildPipeline()
    const result = await pipeline.generate('小明有 8 颗糖，分给同学后还剩 3 颗，分出去了几颗？')

    expect(result.status).toBe('ABANDONED')
    const artifacts = [...store.rows.values()]
    expect(artifacts[0].model).toBe('auto')
    expect(JSON.stringify(artifacts[0].verifyIssues)).toContain('无可绘制对象')
    expect(result.llmCalls).toBeGreaterThan(0)
  })

  it('同题二刷命中指纹缓存：READY 且不再烧 LLM', async () => {
    const first = buildPipeline()
    await first.pipeline.generate(CHICKEN_TEXT)
    const second = buildPipeline({ store: first.store })
    const result = await second.pipeline.generate(CHICKEN_TEXT)

    expect(result.status).toBe('READY')
    expect(result.llmCalls).toBe(0)
    expect(first.store.rows.size).toBe(1)
  })

  it('同题在途：返回 IN_FLIGHT 不重烧预算', async () => {
    const { pipeline, store } = buildPipeline()
    const claim = await store.claimOrCreate(await fingerprintOf(CHICKEN_TEXT), 'chicken-rabbit')
    expect(claim.kind).toBe('CLAIMED')
    const result = await pipeline.generate(CHICKEN_TEXT)

    expect(result.status).toBe('IN_FLIGHT')
  })

  it('裁判打回：ABANDONED 且理由落 verifyIssues', async () => {
    const { pipeline, store } = buildPipeline({ judge: { comments: ['讲解词超纲，出现了初中学名'] } })
    const result = await pipeline.generate('小明有 8 颗糖，分给同学后还剩 3 颗，分出去了几颗？')

    expect(result.status).toBe('ABANDONED')
    const artifact = [...store.rows.values()][0]
    expect(artifact.status).toBe('ABANDONED')
    expect(JSON.stringify(artifact.verifyIssues)).toContain('讲解词超纲')
  })

  it('验证不过回炉一轮：坏幕重做后仍须通过空画布门禁', async () => {
    // 首轮故意产出「断言引用未写入变量」的坏幕；带 feedback 重做时产出好幕
    let firstAttempt = true
    const executor: ExecutorPort = {
      async executeStage(input: ExecutorInput): Promise<ExecutedStage | null> {
        if (firstAttempt || !input.feedback?.length) {
          firstAttempt = false
          return {
            stage: {
              id: input.stage.id,
              narration: input.stage.narration,
              commands: [{ op: 'setVar', name: `${input.stage.id}_v`, value: 1 }],
              asserts: [{ kind: 'equals', actual: { kind: 'state', name: 'never_set' }, expected: { kind: 'state', name: `${input.stage.id}_v` }, label: '坏断言' }],
            },
            llmCalls: 1,
            assertWarnings: [],
          }
        }
        return {
          stage: {
            id: input.stage.id,
            narration: input.stage.narration,
            commands: [{ op: 'setVar', name: `${input.stage.id}_v`, value: 2 }],
            asserts: [{ kind: 'integer', actual: { kind: 'state', name: `${input.stage.id}_v` }, label: '好断言' }],
          },
          llmCalls: 1,
          assertWarnings: [],
        }
      },
    }
    const { pipeline, store } = buildPipeline({ executor })
    const result = await pipeline.generate('小明有 8 颗糖，分给同学后还剩 3 颗，分出去了几颗？')

    expect(result.status).toBe('ABANDONED')
    const artifact = [...store.rows.values()][0]
    expect(artifact.status).toBe('ABANDONED')
    expect(JSON.stringify(artifact.verifyIssues)).toContain('无可绘制对象')
  })
})

describe('S18 预算纪律', () => {
  it('每幕 6 次调用 × 4 幕超 20 次上限：ABANDONED', async () => {
    const hungryExecutor: ExecutorPort = {
      async executeStage(input: ExecutorInput): Promise<ExecutedStage | null> {
        return {
          stage: {
            id: input.stage.id,
            narration: input.stage.narration,
            commands: [{ op: 'setVar', name: `${input.stage.id}_v`, value: 1 }],
            asserts: [{ kind: 'integer', actual: { kind: 'state', name: `${input.stage.id}_v` }, label: '检查' }],
          },
          llmCalls: 6,
          assertWarnings: [],
        }
      },
    }
    const { pipeline, store } = buildPipeline({ planner: { stageCount: 4 }, executor: hungryExecutor })
    const result = await pipeline.generate('小明有 8 颗糖，分给同学后还剩 3 颗，分出去了几颗？')

    expect(result.status).toBe('ABANDONED')
    const artifact = [...store.rows.values()][0]
    expect(artifact.status).toBe('ABANDONED')
    expect(JSON.stringify(artifact.verifyIssues)).toContain('预算')
  })

  it('大纲超过 6 幕：直接 ABANDONED 不进执行、不落产物行', async () => {
    const { pipeline, store } = buildPipeline({ planner: { stageCount: 7 } })
    const result = await pipeline.generate('小明有 8 颗糖，分给同学后还剩 3 颗，分出去了几颗？')

    expect(result.status).toBe('ABANDONED')
    expect(store.rows.size).toBe(0)
  })
})

/** 与 template-registry 同口径的指纹（单测内复算，不导出生产函数）。 */
async function fingerprintOf(problemText: string): Promise<string> {
  const { createHash } = await import('node:crypto')
  return createHash('sha256').update(`chicken-rabbit\n${problemText}`).digest('hex')
}


describe('S18 通用道（兜底梯最后一梯）', () => {
  const PAPER_TEXT = '一张横10厘米竖2厘米的纸，剪一刀后能拼成横5竖4的长方形吗？演示给我看。'
  const PAPER_REQUEST: unknown = { kind: 'pieces', params: { source: [10, 2], target: [5, 4], cuts: 1, pieces: null } }
  const PAPER_SCRIPT: Script = [
    ['router', PAPER_REQUEST],
    ['pieces-plan', { cuts: [{ id: 'p', axis: 'x', at: 5 }], arrangement: '两块上下叠放' }],
    ['pieces-act', { op: 'split', id: 'p', axis: 'x', at: 5 }],
    ['pieces-act', { op: 'arrange', candidates: [{ layout: [['p0'], ['p1']] }] }],
  ]
  const laneWith = (script: Script, kinds: GeneralKind[] = ['pieces', 'wedges']): { lane: GeneralLanePort; ask: ScriptedAsk } => {
    const ask = createScriptedAsk(script)
    return { lane: createGeneralLane(ask, kinds), ask }
  }

  it('模板都不命中时才轮到通用道：READY、产物模型是 general-pieces、脚本过模拟器', async () => {
    const { lane, ask } = laneWith(PAPER_SCRIPT)
    const { pipeline, store } = buildPipeline({ general: lane })
    const result = await pipeline.generate(PAPER_TEXT)
    expect(result.status).toBe('READY')
    // 读题 1 次、剪法 1 次、执行 2 次；总调用数 = 前面几梯报的数 + 通用道的 4 次。
    const ladderOnly = await buildPipeline().pipeline.generate(PAPER_TEXT)
    expect(result.llmCalls).toBe(ladderOnly.llmCalls + 4)
    expect(ask.inputs().map((entry) => entry.tag)).toEqual(['router', 'pieces-plan', 'pieces-act', 'pieces-act'])
    const general = [...store.rows.values()].find((artifact) => artifact.model === GENERAL_PIECES_MODEL)
    expect(general?.status).toBe('READY')
    expect(general?.modelVersion).toBe('general-v1+general-pieces')
    expect(simulateScene(general?.sceneScript as unknown as SceneScript).ok).toBe(true)
    // 前面几梯留下的自动道产物照样如实记成 ABANDONED，不和通用道的混在一起。
    const auto = [...store.rows.values()].find((artifact) => artifact.model === 'auto')
    expect(auto?.status).toBe('ABANDONED')
  })

  it('同题二刷命中指纹缓存：通用道不再被调用', async () => {
    const { lane } = laneWith(PAPER_SCRIPT)
    const { pipeline, store } = buildPipeline({ general: lane })
    await pipeline.generate(PAPER_TEXT)
    const again = await pipeline.generate(PAPER_TEXT)
    // 替身的作答已经用完；再问一次就会报错落成 ABANDONED。结果是 READY 说明没有再问。
    expect(again.status).toBe('READY')
    expect([...store.rows.values()].filter((artifact) => artifact.model === GENERAL_PIECES_MODEL)).toHaveLength(1)
  })

  it('模板题命中时不走通用道', async () => {
    const { lane } = laneWith([])
    const { pipeline } = buildPipeline({ general: lane })
    const result = await pipeline.generate(CHICKEN_TEXT)
    expect(result.status).toBe('READY')
    expect(result.llmCalls).toBe(0)
  })

  it('通用道做不成：沿用前一梯的原因，不落通用道的产物行', async () => {
    const { lane } = laneWith([['router', { kind: 'none', params: { reason: '这是概念题' } }]])
    const { pipeline, store } = buildPipeline({ general: lane })
    const result = await pipeline.generate(PAPER_TEXT)
    expect(result.status).toBe('ABANDONED')
    expect(result.reason).toContain('无可绘制对象')
    expect([...store.rows.values()].some((artifact) => artifact.model.startsWith('general-'))).toBe(false)
  })

  it('点了「还是不会」（本轮没有正文）：取最近一句有内容的孩子消息当题目', async () => {
    const { lane, ask } = laneWith(PAPER_SCRIPT)
    const { pipeline } = buildPipeline({ general: lane })
    const result = await pipeline.generate('', [
      { role: 'CHILD', text: PAPER_TEXT },
      { role: 'ASSISTANT', text: '先想想面积。' },
      { role: 'CHILD', text: '' },
    ])
    expect(result.status).toBe('READY')
    expect(ask.inputs()[0].input.题目).toBe(PAPER_TEXT)
  })

  it('开关没开：整条管线的行为和以前一样；只开了哪类就只做哪类', async () => {
    const closed = buildPipeline()
    expect((await closed.pipeline.generate(PAPER_TEXT)).status).toBe('ABANDONED')
    expect([...closed.store.rows.values()].some((artifact) => artifact.model.startsWith('general-'))).toBe(false)

    const { lane, ask } = laneWith([['router', PAPER_REQUEST]], ['wedges'])
    const { pipeline, store } = buildPipeline({ general: lane })
    const result = await pipeline.generate(PAPER_TEXT)
    expect(result.status).toBe('ABANDONED')
    expect(ask.inputs()).toHaveLength(1)
    expect([...store.rows.values()].some((artifact) => artifact.model.startsWith('general-'))).toBe(false)
  })

  it('模型中途不可用：如实 ABANDONED，不落通用道的产物行', async () => {
    const { lane } = laneWith([['router', PAPER_REQUEST]])
    const { pipeline, store } = buildPipeline({ general: lane })
    const result = await pipeline.generate(PAPER_TEXT)
    expect(result.status).toBe('ABANDONED')
    expect([...store.rows.values()].some((artifact) => artifact.model.startsWith('general-'))).toBe(false)
  })
})

describe('S18 制作进度与没做成的原因（拍板 #17）', () => {
  const PAPER_TEXT = '一张横10厘米竖2厘米的纸，剪一刀后能拼成横5竖4的长方形吗？演示给我看。'
  const PAPER_REQUEST: unknown = { kind: 'pieces', params: { source: [10, 2], target: [5, 4], cuts: 1, pieces: null } }
  const PAPER_SCRIPT: Script = [
    ['router', PAPER_REQUEST],
    ['pieces-plan', { cuts: [{ id: 'p', axis: 'x', at: 5 }], arrangement: '两块上下叠放' }],
    ['pieces-act', { op: 'split', id: 'p', axis: 'x', at: 5 }],
    ['pieces-act', { op: 'arrange', candidates: [{ layout: [['p0'], ['p1']] }] }],
  ]
  const laneWith = (script: Script): { lane: GeneralLanePort; ask: ScriptedAsk } => {
    const ask = createScriptedAsk(script)
    return { lane: createGeneralLane(ask, ['pieces', 'wedges']), ask }
  }
  const LONG_PAPER_TEXT = '一张横12厘米竖2厘米的纸，剪一刀后能拼成横6竖4的长方形吗？'
  const LONG_PAPER_REQUEST: unknown = { kind: 'pieces', params: { source: [12, 2], target: [6, 4], cuts: 1, pieces: null } }
  const CIRCLE_TEXT = '给我用动画讲解下，圆面积的推理过程'
  const CIRCLE_REQUEST: unknown = { kind: 'wedges', params: { kind: 'arc', counts: [8, 16], radius: null } }
  const WEDGE_ANSWER: unknown = { joins: [0, 2], level: [1], direction: 1 }
  const stacked = (): unknown => ({ op: 'arrange', candidates: [{ layout: [['p0'], ['p1']] }] })

  /** 收下编排器报的每一步。替身不花时间，这里只验「报了什么、顺序对不对」。 */
  function collectProgress() {
    const seen: TutorAnimationProgress[] = []
    const report = async (progress: TutorAnimationProgress): Promise<void> => {
      seen.push(progress)
    }
    return { seen, report }
  }

  /** 断言辅助：没放弃就当场失败，放弃了就把结果收窄成带原因归类的那一种。 */
  function expectAbandoned(result: AnimationGenerateResult): AnimationAbandoned {
    if (result.status !== 'ABANDONED') {
      throw new Error(`应当放弃，实际是 ${result.status}`)
    }
    return result
  }

  it('矩形剪拼：依次报看题、想办法、动手；只有阶段码和校验过的个数', async () => {
    const { lane } = laneWith(PAPER_SCRIPT)
    const { pipeline } = buildPipeline({ general: lane })
    const { seen, report } = collectProgress()
    const result = await pipeline.generate(PAPER_TEXT, undefined, report)
    expect(result.status).toBe('READY')
    // 读题阶段规划器和通用道各报一次，去重后只留一条；两个被算核收下的动作各算一步
    expect(seen).toEqual([
      { phase: 'READING' },
      { phase: 'PLANNING' },
      { phase: 'PLANNING', plannedCuts: 1 },
      { phase: 'ACTING', step: 1 },
      { phase: 'ACTING', step: 2 },
    ])
  })

  it('从头再来：报一次「换一种做法」，之前的刀数和步数不再带', async () => {
    const { lane } = laneWith([
      ['router', LONG_PAPER_REQUEST],
      ['pieces-plan', { cuts: [{ id: 'p', axis: 'x', at: 4 }], arrangement: '上下叠放' }],
      ['pieces-act', { op: 'split', id: 'p', axis: 'x', at: 4 }],
      ['pieces-act', stacked()],
      ['pieces-act', { op: 'reset' }],
      ['pieces-act', { op: 'split', id: 'p', axis: 'x', at: 6 }],
      ['pieces-act', stacked()],
    ])
    const { pipeline } = buildPipeline({ general: lane })
    const { seen, report } = collectProgress()
    const result = await pipeline.generate(LONG_PAPER_TEXT, undefined, report)
    expect(result.status).toBe('READY')
    expect(seen).toEqual([
      { phase: 'READING' },
      { phase: 'PLANNING' },
      { phase: 'PLANNING', plannedCuts: 1 },
      { phase: 'ACTING', step: 1 },
      { phase: 'RETRYING' },
      { phase: 'ACTING', step: 1 },
      { phase: 'ACTING', step: 2 },
    ])
  })

  it('原地不动的摆放不算一步；没拼成归「试了没做成」', async () => {
    const { lane } = laneWith([
      ['router', PAPER_REQUEST],
      ['pieces-plan', { cuts: [{ id: 'p', axis: 'x', at: 5 }], arrangement: '上下叠放' }],
      ['pieces-act', { op: 'split', id: 'p', axis: 'x', at: 5 }],
      ['pieces-act', { op: 'place', id: 'p0', turn: 0, x: 0, y: 0 }],
      ['pieces-act', { op: 'place', id: 'p0', turn: 0, x: 0, y: 0 }],
      ['pieces-act', { op: 'place', id: 'p0', turn: 0, x: 0, y: 0 }],
    ])
    const { pipeline } = buildPipeline({ general: lane })
    const { seen, report } = collectProgress()
    const result = expectAbandoned(await pipeline.generate(PAPER_TEXT, undefined, report))
    expect(seen).toEqual([
      { phase: 'READING' },
      { phase: 'PLANNING' },
      { phase: 'PLANNING', plannedCuts: 1 },
      { phase: 'ACTING', step: 1 },
    ])
    expect(result).toMatchObject({ failReason: 'ATTEMPTS_EXHAUSTED' })
    expect(result.reason).toContain('没有进展')
  })

  it('圆面积：读题之后只有一步「想办法」', async () => {
    const { lane } = laneWith([['router', CIRCLE_REQUEST], ['wedges', WEDGE_ANSWER]])
    const { pipeline } = buildPipeline({ general: lane })
    const { seen, report } = collectProgress()
    const result = await pipeline.generate(CIRCLE_TEXT, undefined, report)
    expect(result.status).toBe('READY')
    expect(seen).toEqual([{ phase: 'READING' }, { phase: 'PLANNING' }])
  })

  it('模板题最多报一次看题：正则快道连看题都不用等', async () => {
    // 规划器整理出示例题面后才命中模板：只有等规划器那一次
    const store = new MemoryArtifactStore()
    const fakePlanner = createFakePlanner()
    const examplePlanner: PlannerPort = {
      async plan(input) {
        const plan = await fakePlanner.plan({ problemText: input.problemText })
        return plan && { ...plan, isExample: true, resolvedProblemText: '计算 1/(2×3) + 1/(3×4)' }
      },
    }
    const plannerTemplate = { pipeline: new AnimationPipeline(store, examplePlanner, createFakeExecutor(), createFakeJudge()) }
    const regexTemplate = buildPipeline()
    const first = collectProgress()
    const second = collectProgress()
    expect((await plannerTemplate.pipeline.generate('讲讲分数裂项', undefined, first.report)).status).toBe('READY')
    expect((await regexTemplate.pipeline.generate(CHICKEN_TEXT, undefined, second.report)).status).toBe('READY')
    expect(first.seen).toEqual([{ phase: 'READING' }])
    expect(second.seen).toEqual([])
  })

  it('进度写不进去只记日志，生成照常出卡', async () => {
    const { lane } = laneWith(PAPER_SCRIPT)
    const { pipeline } = buildPipeline({ general: lane })
    const report = async (): Promise<void> => {
      throw new Error('数据库连不上')
    }
    expect((await pipeline.generate(PAPER_TEXT, undefined, report)).status).toBe('READY')
  })

  it('没做成的原因分类：每条放弃路径都归类，通用道试过以它的为准', async () => {
    const plannerRejected = expectAbandoned(await buildPipeline({ planner: { alwaysReject: true } }).pipeline.generate('什么是平行线？'))
    expect(plannerRejected).toMatchObject({ failReason: 'NOT_SUPPORTED' })

    const plannerMissing = expectAbandoned(
      await new AnimationPipeline(
        new MemoryArtifactStore(),
        {
          async plan() {
            return null
          },
        },
        createFakeExecutor(),
        createFakeJudge(),
      ).generate('讲讲分数裂项'),
    )
    expect(plannerMissing).toMatchObject({ failReason: 'UNAVAILABLE' })

    const problemUnclear = expectAbandoned(
      await new AnimationPipeline(
        new MemoryArtifactStore(),
        {
          // 规划器没否决，却也没说清当前是哪道题
          async plan() {
            return { templateModel: null, templateParams: {}, rejected: false, rejectReason: null, stageOutlines: [], canvasNotes: null, modelVersion: 'test' }
          },
        },
        createFakeExecutor(),
        createFakeJudge(),
      ).generate('', [
        { role: 'CHILD', text: '用动画讲讲' },
        { role: 'ASSISTANT', text: '想先看哪道题？' },
        { role: 'CHILD', text: '' },
      ]),
    )
    expect(problemUnclear).toMatchObject({ failReason: 'PROBLEM_UNCLEAR' })
    const noFigures = expectAbandoned(await buildPipeline().pipeline.generate(PAPER_TEXT))
    expect(noFigures).toMatchObject({ failReason: 'NOT_SUPPORTED' })
    expect(noFigures.reason).toContain('无可绘制对象')

    // 日常栈走的就是这条：旧自动道的执行器声明自己画不了图
    const cannotDraw = expectAbandoned(
      await buildPipeline({ executor: { supportsFigures: false, async executeStage() { return null } } })
        .pipeline.generate(PAPER_TEXT),
    )
    expect(cannotDraw).toMatchObject({ failReason: 'NOT_SUPPORTED' })
    expect(cannotDraw.reason).toContain('不能创建图形')

    const notOurKind = expectAbandoned(
      await buildPipeline({ general: laneWith([['router', { kind: 'none', params: { reason: '这是概念题' } }]]).lane })
        .pipeline.generate(PAPER_TEXT),
    )
    expect(notOurKind).toMatchObject({ failReason: 'NOT_SUPPORTED' })
    // 原因两梯都写上：只看前一梯的「不能创建图形」会以为通用道没试过
    expect(notOurKind.reason).toContain('无可绘制对象')
    expect(notOurKind.reason).toContain('通用道：不属于能演示的两类题')

    const unevenArea = expectAbandoned(
      await buildPipeline({
        general: laneWith([['router', { kind: 'pieces', params: { source: [10, 2], target: [5, 3], cuts: 1, pieces: null } }]]).lane,
      }).pipeline.generate('一张横10厘米竖2厘米的纸，剪一刀后能拼成横5竖3的长方形吗？'),
    )
    expect(unevenArea).toMatchObject({ failReason: 'NOT_SUPPORTED' })
    expect(unevenArea.reason).toContain('面积不等')

    const badPlans = expectAbandoned(
      await buildPipeline({
        general: laneWith([['router', PAPER_REQUEST], ['pieces-plan', {}], ['pieces-plan', {}], ['pieces-plan', {}]]).lane,
      }).pipeline.generate(PAPER_TEXT),
    )
    expect(badPlans).toMatchObject({ failReason: 'ATTEMPTS_EXHAUSTED' })
    expect(badPlans.reason).toContain('计划不成立')

    // 规划阶段之后模型没了响应（替身没准备作答就抛错）
    const modelDied = expectAbandoned(
      await buildPipeline({ general: laneWith([['router', PAPER_REQUEST]]).lane }).pipeline.generate(PAPER_TEXT),
    )
    expect(modelDied).toMatchObject({ failReason: 'UNAVAILABLE' })
  })
})

/** 可编程结果 + 调用计数的自由页道替身：管线接管分支在真道上不好造，用假道钉机械纪律。 */
function createFakeFreePageLane(result: FreePageResult): FreePageLanePort & { calls: number; problems: string[] } {
  const lane = {
    calls: 0,
    problems: [] as string[],
    async generate(problemText: string): Promise<FreePageResult> {
      lane.calls += 1
      lane.problems.push(problemText)
      return result
    },
  }
  return lane
}

function gateWith(mode: 'shadow' | 'allowlist' | 'all', allowlist: string[] = []): FreePageGate {
  return {
    mode,
    shouldRun: (childId) => mode === 'shadow' || mode === 'all' || allowlist.includes(childId),
    shouldAttach: (childId) => mode === 'all' || allowlist.includes(childId),
  }
}

describe('S23 自由页道接管（兜底梯最后一梯）', () => {
  const FpOk: FreePageResult = { ok: true, artifactId: 'fp_1', title: '梯形面积公式的由来', stageCount: 3, reused: false, llmCalls: 2, tokens: null, durationMs: 100 }

  function expectAbandoned(result: AnimationGenerateResult): AnimationAbandoned {
    expect(result.status).toBe('ABANDONED')
    return result as AnimationAbandoned
  }

  it('AC-S23 模板命中：不进自由页道', async () => {
    const lane = createFakeFreePageLane(FpOk)
    const { pipeline } = buildPipeline({ freePage: lane, freePageGate: gateWith('all') })
    const result = await pipeline.generate(CHICKEN_TEXT, undefined, undefined, { childId: 'c1' })
    expect(result.status).toBe('READY')
    expect(lane.calls).toBe(0)
  })

  it('AC-S23 梯放弃（NOT_SUPPORTED）：自由页道接管出卡，llmCalls 合计两梯', async () => {
    const lane = createFakeFreePageLane(FpOk)
    const { pipeline } = buildPipeline({ planner: { alwaysReject: true }, freePage: lane, freePageGate: gateWith('all') })
    const result = await pipeline.generate('什么是平行线？', undefined, undefined, { childId: 'c1' })
    expect(result).toMatchObject({ status: 'READY', artifactId: 'fp_1', llmCalls: 3 })
    expect(lane.calls).toBe(1)
    expect(lane.problems[0]).toBe('什么是平行线？')
  })

  it('AC-S23 题没弄清（PROBLEM_UNCLEAR）或服务不可用（UNAVAILABLE）：不尝试自由页道', async () => {
    const lane = createFakeFreePageLane(FpOk)
    const unclear = new AnimationPipeline(
      new MemoryArtifactStore(),
      {
        // 规划器没否决，却也没说清当前是哪道题
        async plan() {
          return { templateModel: null, templateParams: {}, rejected: false, rejectReason: null, stageOutlines: [], canvasNotes: null, modelVersion: 'test' }
        },
      },
      createFakeExecutor(),
      createFakeJudge(),
      null,
      lane,
      gateWith('all'),
    )
    expectAbandoned(await unclear.generate('', [
      { role: 'CHILD', text: '用动画讲讲' },
      { role: 'ASSISTANT', text: '想先看哪道题？' },
      { role: 'CHILD', text: '' },
    ], undefined, { childId: 'c1' }))
    expect(lane.calls).toBe(0)

    const unavailable = new AnimationPipeline(
      new MemoryArtifactStore(),
      {
        async plan() {
          return null
        },
      },
      createFakeExecutor(),
      createFakeJudge(),
      null,
      lane,
      gateWith('all'),
    )
    expectAbandoned(await unavailable.generate('讲讲分数裂项', undefined, undefined, { childId: 'c1' }))
    expect(lane.calls).toBe(0)
  })

  it('AC-S23 shadow 档：道照跑（落产物），返回值沿用梯的结果，孩子侧与 off 档一致', async () => {
    const lane = createFakeFreePageLane(FpOk)
    const shadow = buildPipeline({ planner: { alwaysReject: true }, freePage: lane, freePageGate: gateWith('shadow') })
    const withLane = await shadow.pipeline.generate('什么是平行线？', undefined, undefined, { childId: 'c1' })
    const withoutLane = await buildPipeline({ planner: { alwaysReject: true } }).pipeline.generate('什么是平行线？')
    expect(lane.calls).toBe(1)
    expect(withLane).toEqual(withoutLane)
    expect(withLane).toMatchObject({ status: 'ABANDONED', failReason: 'NOT_SUPPORTED' })
  })

  it('AC-S23 allowlist 档：名单内出卡，名单外不跑不花调用', async () => {
    const lane = createFakeFreePageLane(FpOk)
    const { pipeline } = buildPipeline({ planner: { alwaysReject: true }, freePage: lane, freePageGate: gateWith('allowlist', ['c1']) })
    expect(await pipeline.generate('什么是平行线？', undefined, undefined, { childId: 'c1' })).toMatchObject({ status: 'READY', artifactId: 'fp_1' })
    expect(await pipeline.generate('什么是平行线？', undefined, undefined, { childId: 'c2' })).toMatchObject({ status: 'ABANDONED', failReason: 'NOT_SUPPORTED' })
    expect(lane.calls).toBe(1)
  })

  it('AC-S23 自由页道放弃：归类以它为准，原因拼上两梯', async () => {
    const lane = createFakeFreePageLane({ ok: false, llmCalls: 3, reason: '重写后检查仍不过', failReason: 'ATTEMPTS_EXHAUSTED' })
    const { pipeline } = buildPipeline({ planner: { alwaysReject: true }, freePage: lane, freePageGate: gateWith('all') })
    const result = await pipeline.generate('什么是平行线？', undefined, undefined, { childId: 'c1' })
    expect(result).toMatchObject({ status: 'ABANDONED', failReason: 'ATTEMPTS_EXHAUSTED', llmCalls: 4 })
    expect(expectAbandoned(result).reason).toContain('动画帮不上忙')
    expect(expectAbandoned(result).reason).toContain('自由页道：重写后检查仍不过')
  })

  it('AC-S23 没装配道/闸门/childId 时行为与现状逐项一致：不调自由页道', async () => {
    const lane = createFakeFreePageLane(FpOk)
    const noGate = buildPipeline({ planner: { alwaysReject: true }, freePage: lane })
    expectAbandoned(await noGate.pipeline.generate('什么是平行线？', undefined, undefined, { childId: 'c1' }))
    expect(lane.calls).toBe(0)

    const noChild = buildPipeline({ planner: { alwaysReject: true }, freePage: lane, freePageGate: gateWith('all') })
    expectAbandoned(await noChild.pipeline.generate('什么是平行线？'))
    expect(lane.calls).toBe(0)
  })
})
