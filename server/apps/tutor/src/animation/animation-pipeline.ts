/**
 * 动画生成编排器（S18 B 步核心）：兜底梯 + 预算 + 验证回炉的唯一决策点。
 *
 * 兜底梯（拍板 #9，顺序固定）：
 *   1. 正则快道：题型命中且参数抽得出 → 模板脚本，0 次 LLM；
 *   2. Planner：给模板+参数 → 仍走模板脚本（LLM 抽参）；给大纲 → Executor 逐幕 ReAct；
 *   3. 验证不过回炉一轮（失败幕带意见重执行）；仍不过或预算耗尽 → ABANDONED，无卡。
 *   4. 通用道（S18 通用道，默认关闭）：模板都不命中时，让模型读题、提摆法，由算核出脚本并核验。
 *      只接矩形剪拼与分块重排两类，数量变化不接（算式是否符合题意还没有不靠答案钥匙的校验）。
 * 全程不阻塞解法：本编排器由 worker 在回应落库后异步触发（拍板 #13 方案 B）。
 *
 * 制作进度（拍板 #17）：等规划器之前报一次「看题」，后面的阶段由通用道自己报；这里只透传和去重，不拼文案。
 * 每条放弃路径都带原因归类（给孩子看哪句话由它定），原因原文只进日志。
 */
import { Inject, Injectable, Optional } from '@nestjs/common'
import { logger } from '@server/log'
import type { SceneScript, SceneStage, TutorAnimationFailReason } from '@learna/contracts'
import { detectTemplate, findTemplateByModel, sceneFingerprint } from './template-registry'
import { ARTIFACT_STORE, type ArtifactStorePort } from './artifact-store'
import { ANIMATION_EXECUTOR, type ExecutorPort, type ExecutorInput } from './pipeline/executor.port'
import { ANIMATION_JUDGE, type JudgePort } from './pipeline/judge.port'
import { ANIMATION_PLANNER, planLooksSane, type PlannerInput, type PlannerPort } from './pipeline/planner.port'
import { createProgressReporter, type ReportAnimationProgress } from './pipeline/progress'
import { LlmBudget, verifyScript } from './pipeline/verify'
import { hasRenderableAutoFigure } from './renderable'
import { FRACTION_TELESCOPE_MODEL } from './templates/fraction-telescope'
import { GENERAL_HORSE_MODEL } from './templates/general-horse'
import { GENERAL_HORSE_EXAMPLE } from './general-horse-lesson'
import { GENERAL_LANE, type GeneralLanePort } from './general/general-lane'
import { GENERAL_PIECES_MODEL } from './general/pieces-scene'
import { GENERAL_WEDGES_MODEL } from './general/wedges-scene'
import { FREE_PAGE_GATE, type FreePageGate } from './freepage/create-lane-from-env'
import { FREE_PAGE_LANE, type FreePageLanePort } from './freepage/freepage-lane'

/** 通用道会产出的两种模型；缓存按它们各自的指纹查。 */
const GENERAL_MODELS = [GENERAL_PIECES_MODEL, GENERAL_WEDGES_MODEL] as const

/** 放弃的结果一定带原因归类（拍板 #17）：前端据此换文案，所以做成必填而不是可选。 */
export interface AnimationAbandoned {
  artifactId: string
  status: 'ABANDONED'
  /** 本轮 LLM 调用数（观测用，IN_FLIGHT 时为 0） */
  llmCalls: number
  /** 未创建产物时也要保留降级原因，避免日志只剩状态。 */
  reason?: string
  /** 孩子能看懂的原因分类；细节看 reason。 */
  failReason: TutorAnimationFailReason
}

export type AnimationGenerateResult =
  | { artifactId: string; status: 'READY' | 'IN_FLIGHT'; llmCalls: number }
  | AnimationAbandoned

@Injectable()
export class AnimationPipeline {
  constructor(
    @Inject(ARTIFACT_STORE) private readonly artifacts: ArtifactStorePort,
    @Inject(ANIMATION_PLANNER) private readonly planner: PlannerPort,
    @Inject(ANIMATION_EXECUTOR) private readonly executor: ExecutorPort,
    @Inject(ANIMATION_JUDGE) private readonly judge: JudgePort,
    // 通用道默认关闭：没开时这里是 null，整条管线的行为和以前完全一样。
    @Optional() @Inject(GENERAL_LANE) private readonly general: GeneralLanePort | null = null,
    // 自由页道（S23）默认关闭：没开时这里是 null，整条管线的行为和以前完全一样。
    @Optional() @Inject(FREE_PAGE_LANE) private readonly freePage: FreePageLanePort | null = null,
    // 放量闸门与道同开同关（同一批环境开关）；道开着而闸门缺失时按不跑处理。
    @Optional() @Inject(FREE_PAGE_GATE) private readonly freePageGate: FreePageGate | null = null,
  ) {}

  /**
   * 入口：题面 → 兜底梯 → 产物状态。永不抛异常（动画失败不该拖垮回应链路）。
   * reportProgress 由调用方落库（拍板 #17），不传就只生成不报。
   * options.childId 供自由页道查放量闸门；不传（或没装配）自由页道不跑，行为与以前完全一样。
   */
  async generate(
    problemText: string,
    conversation?: PlannerInput['conversation'],
    reportProgress?: ReportAnimationProgress,
    options?: { childId?: string },
  ): Promise<AnimationGenerateResult> {
    const budget = new LlmBudget()
    const report = createProgressReporter(reportProgress)
    try {
      const outcome = await this.runLadder(problemText.trim(), budget, conversation, report)
      if (outcome.status !== 'ABANDONED') {
        return outcome
      }
      const afterGeneral = this.general
        ? (await this.runGeneralLane(problemText.trim(), conversation, budget, outcome, report)) ?? outcome
        : outcome
      if (afterGeneral.status !== 'ABANDONED') {
        return afterGeneral
      }
      return (await this.runFreePageLane(problemText.trim(), afterGeneral, options?.childId, report)) ?? afterGeneral
    } catch (error) {
      logger.warn('[tutor] animation generation failed', error)
      return { artifactId: '', status: 'ABANDONED', llmCalls: budget.spent, failReason: 'UNAVAILABLE' }
    }
  }

  private async runLadder(
    problemText: string,
    budget: LlmBudget,
    conversation: PlannerInput['conversation'] | undefined,
    report: ReportAnimationProgress,
  ): Promise<AnimationGenerateResult> {
    // 多轮对话中最新一句可能是追问或改题，先让规划器判断，不能直接命中旧题模板。
    const needsContext = (conversation?.filter((message) => message.role === 'CHILD').length ?? 0) > 1
    const regexHit = needsContext ? null : findRegexTemplate(problemText)
    if (regexHit) {
      return this.generateFromTemplate(regexHit.model, regexHit.params, problemText, budget, `template:${regexHit.model}`)
    }
    // 第 2 梯：Planner（1 次调用；不可用即出梯）
    if (!budget.spend(1)) return this.abandon('预算耗尽于规划前', budget, 'ATTEMPTS_EXHAUSTED')
    // 规划器要先看题判断怎么讲；走真模型时，这是孩子等解法时看得见的第一段等待。
    await report({ phase: 'READING' })
    const plan = await this.planner.plan({ problemText, ...(needsContext ? { conversation } : {}) })
    if (!plan) return this.abandon('Planner 不可用或输出不合法', budget, 'UNAVAILABLE')
    if (plan.rejected) return this.abandon(`Planner 否决：${plan.rejectReason ?? '不适合动画'}`, budget, 'NOT_SUPPORTED')
    const selectedProblemText = needsContext || plan.isExample ? plan.resolvedProblemText?.trim() : problemText
    if (!selectedProblemText) return this.abandon('未能确定当前题面或示例', budget, 'PROBLEM_UNCLEAR')
    // 示例与原题不能共用指纹或标题，避免孩子把示例误认为自己提供的题目。
    const resolvedProblemText = plan.isExample
      ? `示例：${selectedProblemText.replace(/^示例[：:]\s*/, '')}`
      : selectedProblemText
    // 规划器整理出的题面也要重新尝试确定性模板；无需依赖模型记住所有模板名称。
    const resolvedTemplate = findRegexTemplate(resolvedProblemText)
    if (resolvedTemplate) {
      return this.generateFromTemplate(resolvedTemplate.model, resolvedTemplate.params, resolvedProblemText, budget, `template:${resolvedTemplate.model}+llm`)
    }
    const sanity = planLooksSane(plan)
    if (sanity.length > 0) return this.abandon(`大纲不合规：${sanity.join('；')}`, budget, 'ATTEMPTS_EXHAUSTED')

    if (plan.templateModel && findTemplateByModel(plan.templateModel)) {
      return this.generateFromTemplate(plan.templateModel, plan.templateParams, resolvedProblemText, budget, `template:${plan.templateModel}+llm`)
    }
    // 只把解析后的题面传给共享缓存和执行器，避免把整段对话写进动画产物。
    if (this.executor.supportsFigures === false) {
      return this.abandon('未命中模板且执行器不能创建图形，降级为文字解法', budget, 'NOT_SUPPORTED')
    }
    return this.generateAuto(plan, resolvedProblemText, budget)
  }

  /**
   * 兜底梯的最后一梯：通用道交出核验过的脚本，这里只管认领产物、入库、出 READY。
   * 取不到题面就返回 null，沿用前一梯（ladder）的结果；通用道试过但没做成时，原因写全两梯的，
   * 给孩子看的归类以通用道的为准——它真的试过。
   */
  private async runGeneralLane(
    problemText: string,
    conversation: PlannerInput['conversation'] | undefined,
    budget: LlmBudget,
    ladder: AnimationAbandoned,
    report: ReportAnimationProgress,
  ): Promise<AnimationGenerateResult | null> {
    const ladderReason = ladder.reason ?? ''
    const problem = resolveGeneralProblem(problemText, conversation)
    if (!problem) {
      logger.info('[tutor] animation general lane skipped', { reason: '题面为空', ladderReason })
      return null
    }
    const { text, original } = problem
    // 同题复用要在花模型调用之前命中：两种演示的指纹都由题面决定，先查一遍。
    for (const model of GENERAL_MODELS) {
      const cached = await this.artifacts.findReadyByFingerprint(sceneFingerprint(model, text))
      if (cached) {
        logger.info('[tutor] animation general lane cache hit', { model })
        return { artifactId: cached.artifactId, status: 'READY', llmCalls: budget.spent }
      }
    }
    const produced = await this.general?.generate(text, original, report)
    if (!produced) {
      return null
    }
    logger.info('[tutor] animation general lane finished', {
      ok: produced.script !== null,
      calls: produced.calls,
      reason: produced.reason ?? undefined,
      ladderReason,
    })
    if (!produced.script) {
      return {
        ...ladder,
        llmCalls: budget.spent + produced.calls,
        reason: `${ladderReason}；通用道：${produced.reason}`,
        failReason: produced.failReason,
      }
    }
    const fingerprint = produced.script.meta.fingerprint
    const claim = await this.artifacts.claimOrCreate(fingerprint, produced.script.meta.model)
    if (claim.kind === 'READY') return { artifactId: claim.artifact.artifactId, status: 'READY', llmCalls: budget.spent + produced.calls }
    if (claim.kind === 'IN_FLIGHT') return { artifactId: claim.artifact.artifactId, status: 'IN_FLIGHT', llmCalls: budget.spent + produced.calls }
    // 通用道自己已经验过一遍；入库前再过一次，防线不嫌多。
    const issues = verifyScript(produced.script)
    if (issues.length > 0) {
      await this.artifacts.markAbandoned(claim.artifact.artifactId, issues)
      return {
        artifactId: claim.artifact.artifactId,
        status: 'ABANDONED',
        llmCalls: budget.spent + produced.calls,
        reason: issues.join('；'),
        failReason: 'ATTEMPTS_EXHAUSTED',
      }
    }
    await this.artifacts.markReady(claim.artifact.artifactId, fingerprint, produced.script, `general-v1+${produced.script.meta.model}`)
    return { artifactId: claim.artifact.artifactId, status: 'READY', llmCalls: budget.spent + produced.calls }
  }

  /** 模板快道：脚本由确定性模板组装，验证不过视为模板 bug（落 ABANDONED，不回炉）。 */
  private async generateFromTemplate(
    model: string,
    params: Record<string, number>,
    problemText: string,
    budget: LlmBudget,
    modelVersion: string,
  ): Promise<AnimationGenerateResult> {
    const entry = findTemplateByModel(model)
    if (!entry) return this.abandon(`未知模板 ${model}`, budget, 'UNAVAILABLE')
    // 典范画布不是任意几何题的真实坐标，不能把具体条件替换成它。
    if (model === GENERAL_HORSE_MODEL && problemText !== GENERAL_HORSE_EXAMPLE) {
      return this.abandon('将军饮马题设无法可靠映射到画布，降级为文字解法', budget, 'NOT_SUPPORTED')
    }
    let fingerprint: string
    let script: SceneScript
    try {
      // 裂项模板更新过场景和播放器，换版本指纹避免复用旧 HTML 快照。
      const fingerprintModel = model === FRACTION_TELESCOPE_MODEL ? `${model}:katex-v3` : model
      fingerprint = sceneFingerprint(fingerprintModel, problemText)
      script = entry.buildScript(params, problemText, fingerprint)
      if (problemText.startsWith('示例：')) {
        script.meta.title = `示例 · ${script.meta.title}`
      }
    } catch (error) {
      // 参数校验不过（如 LLM 抽参抽错）：不硬凑，出梯
      return this.abandon(`模板参数不合法：${error instanceof Error ? error.message : String(error)}`, budget, 'ATTEMPTS_EXHAUSTED')
    }
    const claim = await this.artifacts.claimOrCreate(fingerprint, model)
    if (claim.kind === 'READY') return { artifactId: claim.artifact.artifactId, status: 'READY', llmCalls: budget.spent }
    if (claim.kind === 'IN_FLIGHT') return { artifactId: claim.artifact.artifactId, status: 'IN_FLIGHT', llmCalls: budget.spent }

    const issues = verifyScript(script)
    if (issues.length > 0) {
      await this.artifacts.markAbandoned(claim.artifact.artifactId, issues)
      return { artifactId: claim.artifact.artifactId, status: 'ABANDONED', llmCalls: budget.spent, reason: issues.join('；'), failReason: 'ATTEMPTS_EXHAUSTED' }
    }
    await this.artifacts.markReady(claim.artifact.artifactId, fingerprint, script, modelVersion)
    return { artifactId: claim.artifact.artifactId, status: 'READY', llmCalls: budget.spent }
  }

  /** 自动道：认领产物 → 逐幕执行 → 组装 → 验证 →（回炉一轮）→ 裁判 → READY/ABANDONED。 */
  private async generateAuto(
    plan: NonNullable<Awaited<ReturnType<PlannerPort['plan']>>>,
    problemText: string,
    budget: LlmBudget,
  ): Promise<AnimationGenerateResult> {
    const fingerprint = sceneFingerprint('auto', problemText)
    const claim = await this.artifacts.claimOrCreate(fingerprint, 'auto')
    if (claim.kind === 'READY') return { artifactId: claim.artifact.artifactId, status: 'READY', llmCalls: budget.spent }
    if (claim.kind === 'IN_FLIGHT') return { artifactId: claim.artifact.artifactId, status: 'IN_FLIGHT', llmCalls: budget.spent }

    const knownFigureIds: string[] = []
    const stages: SceneStage[] = []
    const stageFeedback = new Map<string, string[]>()

    for (const outline of plan.stageOutlines) {
      const executed = await this.executeOneStage(outline.id, problemText, plan, knownFigureIds, stageFeedback.get(outline.id) ?? [], budget)
      if (!executed) {
        await this.artifacts.markAbandoned(claim.artifact.artifactId, [
          `幕 ${outline.id} 执行失败${budget.overrun ? '（预算耗尽）' : ''}`,
        ])
        return { artifactId: claim.artifact.artifactId, status: 'ABANDONED', llmCalls: budget.spent, failReason: 'ATTEMPTS_EXHAUSTED' }
      }
      stages.push(executed)
    }

    const script = assembleScript(plan, problemText, fingerprint, stages)
    const issues = verifyScript(script)
    if (issues.length > 0) {
      // 回炉一轮（拍板 #8）：把失败幕的意见喂回执行器重做，预算内才允许
      const redone = await this.redoFailingStages(script, issues, plan, problemText, budget)
      if (!redone) {
        await this.artifacts.markAbandoned(claim.artifact.artifactId, issues)
        return { artifactId: claim.artifact.artifactId, status: 'ABANDONED', llmCalls: budget.spent, failReason: 'ATTEMPTS_EXHAUSTED' }
      }
    }
    // 裁判一次（预算内；讲稿质量复核，数学已由代码断言背书）
    if (budget.spend(1)) {
      const verdict = await this.judge.judge({ problemText, script })
      if (!verdict.pass && verdict.comments.length > 0) {
        // 裁判意见只做一轮回炉依据：把所有幕重讲一遍超预算，落到 ABANDONED 交给兜底
        await this.artifacts.markAbandoned(claim.artifact.artifactId, [`裁判打回：${verdict.comments.join('；')}`])
        return { artifactId: claim.artifact.artifactId, status: 'ABANDONED', llmCalls: budget.spent, failReason: 'ATTEMPTS_EXHAUSTED' }
      }
    }
    // 状态变量不参与 SVG 绘制；没有图形的自动脚本不能作为动画卡发布。
    if (!hasRenderableAutoFigure(script)) {
      const reason = '自动道无可绘制对象，降级为文字解法'
      await this.artifacts.markAbandoned(claim.artifact.artifactId, [reason])
      return { artifactId: claim.artifact.artifactId, status: 'ABANDONED', llmCalls: budget.spent, reason, failReason: 'NOT_SUPPORTED' }
    }
    await this.artifacts.markReady(claim.artifact.artifactId, fingerprint, script, plan.modelVersion)
    return { artifactId: claim.artifact.artifactId, status: 'READY', llmCalls: budget.spent }
  }

  /** 单幕执行：先执行后入账，超限即弃（预算是止损闸，不是预支额度）。 */
  private async executeOneStage(
    stageId: string,
    problemText: string,
    plan: NonNullable<Awaited<ReturnType<PlannerPort['plan']>>>,
    knownFigureIds: string[],
    feedback: string[],
    budget: LlmBudget,
  ): Promise<SceneStage | null> {
    const outline = plan.stageOutlines.find((entry) => entry.id === stageId)
    if (!outline) return null
    const input: ExecutorInput = {
      problemText,
      canvasNotes: plan.canvasNotes,
      stage: outline,
      knownFigureIds,
      feedback,
    }
    const executed = await this.executor.executeStage(input)
    if (!executed) return null
    if (!budget.spend(executed.llmCalls)) return null
    return executed.stage
  }

  /** 回炉：只重做验证失败的幕（意见作反馈），成功后替换并复验。 */
  private async redoFailingStages(
    script: SceneScript,
    issues: string[],
    plan: NonNullable<Awaited<ReturnType<PlannerPort['plan']>>>,
    problemText: string,
    budget: LlmBudget,
  ): Promise<boolean> {
    const failingIds = issues
      .map((issue) => issue.match(/幕 (s[\w-]+)：/)?.[1] ?? '')
      .filter(Boolean)
    if (failingIds.length === 0) return false
    const knownFigureIds = script.figures.map((figure) => figure.id)
    const feedbackById = new Map<string, string[]>()
    for (const stageId of failingIds) {
      feedbackById.set(stageId, issues.filter((issue) => issue.includes(`幕 ${stageId}`)))
    }
    const replaced = new Map<string, SceneStage>()
    for (const stageId of failingIds) {
      const outline = plan.stageOutlines.find((entry) => entry.id === stageId)
      if (!outline) return false
      const executed = await this.executeOneStage(stageId, problemText, plan, knownFigureIds, feedbackById.get(stageId) ?? [], budget)
      if (!executed) return false
      replaced.set(stageId, executed)
    }
    const candidate: SceneScript = {
      ...script,
      stages: script.stages.map((stage) => replaced.get(stage.id) ?? stage),
    }
    const remaining = verifyScript(candidate)
    if (remaining.length > 0) return false
    script.stages = candidate.stages
    return true
  }

  private async abandon(reason: string, budget: LlmBudget, failReason: TutorAnimationFailReason): Promise<AnimationGenerateResult> {
    return { artifactId: '', status: 'ABANDONED', llmCalls: budget.spent, reason, failReason }
  }

  /**
   * 兜底梯的最后一梯：自由页道（S23）。触发定稿：前面的梯都放弃，且原因是「试了没做成」
   * 或「这道题现在做不了」才试；题目没弄清（PROBLEM_UNCLEAR）、模型服务不可用（UNAVAILABLE）不试。
   * shadow 档只跑只落结果（道内部认领/落库），返回 null 沿用梯的结果——孩子侧与 off 档逐项一致。
   * 放弃时给孩子看的归类以自由页道为准（它真的试过），原因原文拼上两梯的。
   */
  private async runFreePageLane(
    problemText: string,
    ladder: AnimationAbandoned,
    childId: string | undefined,
    report: ReportAnimationProgress,
  ): Promise<AnimationGenerateResult | null> {
    if (!this.freePage || !this.freePageGate || !childId) {
      logger.info('[tutor] animation free-page lane skipped', {
        assembled: this.freePage !== null,
        gated: this.freePageGate !== null,
        hasChild: childId !== undefined,
      })
      return null
    }
    if (ladder.failReason !== 'ATTEMPTS_EXHAUSTED' && ladder.failReason !== 'NOT_SUPPORTED') {
      return null
    }
    if (!this.freePageGate.shouldRun(childId)) {
      logger.info('[tutor] animation free-page lane skipped', { reason: 'gate-closed', mode: this.freePageGate.mode })
      return null
    }
    const shadow = !this.freePageGate.shouldAttach(childId)
    logger.info('[tutor] animation free-page lane started', { shadow })
    const produced = await this.freePage.generate(problemText, undefined, report)
    if (shadow) {
      logger.info('[tutor] animation free-page lane shadow', {
        ok: produced.ok,
        artifactId: produced.ok ? produced.artifactId : null,
        llmCalls: produced.llmCalls,
        failReason: produced.ok ? null : produced.failReason,
      })
      return null
    }
    if (!produced.ok) {
      const ladderReason = ladder.reason ?? ''
      logger.info('[tutor] animation free-page lane finished', {
        ok: false,
        artifactId: null,
        llmCalls: produced.llmCalls,
        failReason: produced.failReason,
        reason: produced.reason,
        shadow,
      })
      return {
        artifactId: '',
        status: 'ABANDONED',
        llmCalls: ladder.llmCalls + produced.llmCalls,
        reason: ladderReason ? `${ladderReason}；自由页道：${produced.reason}` : `自由页道：${produced.reason}`,
        failReason: produced.failReason,
      }
    }
    logger.info('[tutor] animation free-page lane finished', {
      ok: true,
      artifactId: produced.artifactId,
      llmCalls: produced.llmCalls,
      failReason: null,
      reason: null,
      shadow,
    })
    return { artifactId: produced.artifactId, status: 'READY', llmCalls: ladder.llmCalls + produced.llmCalls }
  }
}

/**
 * 通用道要拿孩子原话里的题目：点了「还是不会」时本轮没有正文，就取最近一句有内容的孩子消息。
 * 取不到就不做，不让模型凭空猜题。题目用解析后的（进脚本、算指纹），原话只给读题参考。
 */
function resolveGeneralProblem(
  problemText: string,
  conversation: PlannerInput['conversation'] | undefined,
): { text: string; original: string } | null {
  let original = ''
  for (let index = (conversation?.length ?? 0) - 1; index >= 0; index--) {
    const message = conversation?.[index]
    if (message?.role === 'CHILD' && message.text.trim()) {
      original = message.text.trim()
      break
    }
  }
  const text = problemText.trim() || original
  return text ? { text, original: original || text } : null
}

/** 正则快道：命中且参数抽得出才返回（宁漏勿错，漏了还有 Planner 兜）。 */
function findRegexTemplate(problemText: string): { model: string; params: Record<string, number> } | null {
  const entry = detectTemplate(problemText)
  if (!entry) return null
  const params = entry.tryExtractParams(problemText)
  if (!params) return null
  return { model: entry.model, params }
}

/** 大纲 + 执行结果 → SceneScript（auto 道的 figures 先空：v1 只表达数量关系，视觉随 op 扩容）。 */
function assembleScript(
  plan: NonNullable<Awaited<ReturnType<PlannerPort['plan']>>>,
  problemText: string,
  fingerprint: string,
  stages: SceneStage[],
): SceneScript {
  return {
    version: 1,
    meta: {
      model: 'auto',
      fingerprint,
      title: `动画讲解 · ${problemText.slice(0, 10)}`,
      problemText,
    },
    params: plan.templateParams,
    figures: [],
    stages,
    interactions: [],
  }
}
