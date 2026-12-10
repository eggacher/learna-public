/**
 * 自由页道（S23）的编排：独立解题 → 写页面 → 静态检查 → 逐幕实跑 → 结论核对 → 落产物。
 *
 * 与通用道的分工不同：这条道自带指纹命名空间（free-page 道、模型名、提示版本）和产物仓交互
 * （认领/就绪/放弃都在这里做），动画管线（步 6）只管触发条件和档位，拿到 artifactId 去组视图。
 * 每次最多 3 次模型调用（解题、写页面、必要时重写一次）；检查和重写都不报进度（拍板）。
 * 逐幕实跑的 runner 由调用方给：真实实现是无头浏览器（步 4 接入），单测与替身给脚本化 runner。
 */
import type { TutorAnimationFailReason } from '@learna/contracts'
import { ignoreProgress, type ReportAnimationProgress } from '../pipeline/progress'
import { sceneFingerprint } from '../template-registry'
import type { ArtifactKind, ArtifactStorePort, FreePageCheckReport, FreePageReadyPage } from '../artifact-store'
import { compareWithSolver } from './cross-check'
import { verifyPageMath, verifySolvedMath, type VerifiedFinal } from './math-verification'
import { repairInput, solveInput, writeInput, FREE_PAGE_PROMPT_VERSION, type FreePageAsk, type FreePagePromptTag } from './prompts'
import { staticChecks, shapeChecks, type FreePageAnswer } from './static-checks'
import { combineChecks, injectFacts, type FreePageRuntime } from './runtime-checks'
import { renderFreePageShellHtml } from './free-page-shell'

/** 卡与产物的 model 取值（步 1 定稿）。 */
export const FREE_PAGE_MODEL = 'free-page'

/** 一次生成最多问模型几次：解题 1 次、写页面 1 次、必要时重写 1 次（卡上拍板，不做自动局部修改）。 */
export const FREE_PAGE_CALL_BUDGET = 3

/** 浏览器实跑一页的端口：真实实现走 playwright-core（步 4），起不了浏览器要抛错（判不过）。 */
export type FreePageRunner = (html: string) => Promise<FreePageRuntime>

export interface FreePageLanePort {
  /**
   * 一次尝试的全过程。problemText 是解析出的题目（进页面、算指纹）；originalText 是孩子原话，
   * 只给读题参考。report 只报两个阶段：解题前 READING、写页面前 PLANNING（检查与重写不报）。
   */
  generate(problemText: string, originalText?: string, report?: ReportAnimationProgress): Promise<FreePageResult>
}

/** 指纹按「free-page 道、模型名、提示版本」命名空间：换模型或改提示不会命中旧页面。 */
export function freePageFingerprint(modelName: string, problemText: string): string {
  return sceneFingerprint(`free-page/${modelName}/${FREE_PAGE_PROMPT_VERSION}`, problemText)
}

/** 做不成时带原因归类：给孩子看哪句话由它定，原因原文只进日志。 */
export type FreePageResult =
  | {
      ok: true
      artifactId: string
      title: string
      stageCount: number
      /** 本轮是否命中同题缓存（没花模型调用）。 */
      reused: boolean
      llmCalls: number
      tokens: { prompt: number; completion: number } | null
      durationMs: number
    }
  | { ok: false; llmCalls: number; reason: string; failReason: TutorAnimationFailReason }

export const FREE_PAGE_LANE = Symbol('TUTOR_FREE_PAGE_LANE')

/** 自由页道对产物仓的窄视角：编排只用认领/就绪/放弃三个动作和这几个字段，与 Prisma 行解耦。 */
export interface FreePageArtifactClaim {
  kind: 'READY' | 'IN_FLIGHT' | 'CLAIMED'
  artifactId: string
  /** READY 时的页面元信息（复用时取标题和幕数用）。 */
  pageMeta?: unknown
}

export interface FreePageArtifactStore {
  claimOrCreate(fingerprint: string, model: string, kind?: ArtifactKind): Promise<FreePageArtifactClaim>
  markReadyFreePage(artifactId: string, fingerprint: string, snapshotHtml: string, page: FreePageReadyPage): Promise<unknown>
  markAbandoned(artifactId: string, issues: string[]): Promise<void>
}

/** 把完整的产物仓端口收窄成自由页道要的样子（createFreePageLaneFromEnv 用）。 */
export function adaptArtifactStore(store: ArtifactStorePort): FreePageArtifactStore {
  return {
    claimOrCreate: async (fingerprint, model, kind) => {
      const claim = await store.claimOrCreate(fingerprint, model, kind ?? 'free-page')
      return { kind: claim.kind, artifactId: claim.artifact.artifactId, pageMeta: claim.artifact.pageMeta }
    },
    markReadyFreePage: (artifactId, fingerprint, snapshotHtml, page) => store.markReadyFreePage(artifactId, fingerprint, snapshotHtml, page),
    markAbandoned: (artifactId, issues) => store.markAbandoned(artifactId, issues),
  }
}

class BudgetExceeded extends Error {}

/** 起不了无头浏览器（找不到可执行文件/启动崩）。拍板 #4：起不了浏览器等于冒烟不过，不重写直接判不过。 */
export class FreePageBrowserUnavailableError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'FreePageBrowserUnavailableError'
  }
}

/** 供编排用的模型答案视图：visualizable:false 是正当回答（这道题不适合动画），不是检查失败。 */
type WriteAttempt =
  | { kind: 'not-visualizable'; reason: string }
  | { kind: 'answer'; answer: FreePageAnswer }

function asWriteAttempt(raw: unknown): WriteAttempt {
  if (!raw || typeof raw !== 'object') {
    return { kind: 'answer', answer: raw as FreePageAnswer }
  }
  const record = raw as Record<string, unknown>
  if (record.visualizable === false) {
    return { kind: 'not-visualizable', reason: typeof record.reason === 'string' && record.reason ? record.reason : '这道题不合适用动画来讲' }
  }
  return { kind: 'answer', answer: record as FreePageAnswer }
}

/** 写页面答案里带回的 token 用量（createFreePageAsk 附上；替身不带回，记 null）。 */
function readUsage(answer: unknown): { prompt: number; completion: number } | null {
  if (!answer || typeof answer !== 'object') {
    return null
  }
  const usage = (answer as Record<string, unknown>).usage
  if (!usage || typeof usage !== 'object') {
    return null
  }
  const record = usage as Record<string, unknown>
  if (typeof record.prompt !== 'number' || typeof record.completion !== 'number') {
    return null
  }
  return { prompt: record.prompt, completion: record.completion }
}

/** 挑出检查通过后要用的页面信息；html/title/幕数在检查全过时一定有效。 */
function pageOf(answer: FreePageAnswer): { html: string; title: string } {
  return { html: typeof answer.html === 'string' ? answer.html : '', title: typeof answer.title === 'string' ? answer.title : '' }
}

export function createFreePageLane(
  ask: FreePageAsk,
  artifacts: FreePageArtifactStore,
  runner: FreePageRunner,
  modelName: string,
): FreePageLanePort {
  return {
    async generate(problemText, originalText = problemText, report = ignoreProgress) {
      const started = Date.now()
      let calls = 0
      // token 用量放持有者对象里：闭包里赋值，直接用 let 会被 TS 收窄成 null。
      const spend: { tokens: { prompt: number; completion: number } | null } = { tokens: null }
      const countedAsk = async (tag: FreePagePromptTag, input: Record<string, unknown>): Promise<unknown> => {
        if (calls >= FREE_PAGE_CALL_BUDGET) {
          throw new BudgetExceeded(`自由页的模型调用超过 ${FREE_PAGE_CALL_BUDGET} 次`)
        }
        calls += 1
        const raw = await ask(tag, input)
        const usage = readUsage(raw)
        if (usage) {
          spend.tokens = usage
        }
        return raw
      }
      try {
        const fingerprint = freePageFingerprint(modelName, problemText)
        const claim = await artifacts.claimOrCreate(fingerprint, FREE_PAGE_MODEL, 'free-page')
        if (claim.kind === 'READY') {
          // 同题复用要在花模型调用之前命中：指纹由题面+模型+提示版本决定。
          const meta = (claim.pageMeta ?? {}) as { title?: unknown; stageCount?: unknown }
          return {
            ok: true,
            artifactId: claim.artifactId,
            title: typeof meta.title === 'string' ? meta.title : '',
            stageCount: typeof meta.stageCount === 'number' ? meta.stageCount : 0,
            reused: true,
            llmCalls: 0,
            tokens: null,
            durationMs: Date.now() - started,
          }
        }
        if (claim.kind === 'IN_FLIGHT') {
          return { ok: false, llmCalls: calls, reason: '同题已有一次生成在进行，等它出结果', failReason: 'UNAVAILABLE' }
        }
        const artifactId = claim.artifactId

        // 解题：模型独立解一次，只用来核对（卡上拍板的「一次生成」第 1 步）。
        await report({ phase: 'READING' })
        const solved = await countedAsk('solve', solveInput(problemText))
        const solvedRecord = (typeof solved === 'object' && solved !== null ? solved : {}) as Record<string, unknown>
        if (solvedRecord.answerable === false) {
          const reason = typeof solvedRecord.reason === 'string' && solvedRecord.reason ? solvedRecord.reason : '这道题算不出结果'
          await artifacts.markAbandoned(artifactId, [`独立解题认为这道题算不了：${reason}`])
          return { ok: false, llmCalls: calls, reason: `这道题现在做不了：${reason}`, failReason: 'NOT_SUPPORTED' }
        }

        const verified = verifySolvedMath(problemText, solved)
        if (!verified.ok) {
          await artifacts.markAbandoned(artifactId, [verified.reason])
          return { ok: false, llmCalls: calls, reason: verified.reason, failReason: 'ATTEMPTS_EXHAUSTED' }
        }

        // 写页面：按题面写一页，带分幕接口和最终结论。
        await report({ phase: 'PLANNING' })
        // 不传解题 value/formula；名称来自解题模型，仍可能间接包含信息。
        const resultTargets = verified.values.map(({ resultId, label }) => ({ resultId, label }))
        const first = asWriteAttempt(await countedAsk('write', writeInput(problemText, resultTargets)))
        if (first.kind === 'not-visualizable') {
          await artifacts.markAbandoned(artifactId, [`模型判断不适合做动画：${first.reason}`])
          return { ok: false, llmCalls: calls, reason: first.reason, failReason: 'NOT_SUPPORTED' }
        }
        const firstCheck = await checkAnswer(first.answer, solved, verified.values, runner)
        const verdict = await settle(firstCheck, first.answer, solved, verified.values, runner, countedAsk, problemText, artifacts, artifactId)
        if (verdict.kind === 'fail') {
          return { ok: false, llmCalls: calls, reason: `自由页没通过检查：${verdict.issues.join('；')}`, failReason: 'ATTEMPTS_EXHAUSTED' }
        }

        // 出卡：外壳包好页面存快照（App 加载的是外壳），pageSource 留模型原始页面（权威数据）。
        await artifacts.markReadyFreePage(artifactId, fingerprint, renderFreePageShellHtml({
          title: verdict.page.title,
          problemText,
          pageHtml: verdict.page.html,
        }), {
          source: verdict.page.html,
          title: verdict.page.title,
          stageCount: verdict.stageCount,
          promptVersion: FREE_PAGE_PROMPT_VERSION,
          modelVersion: `${modelName}@${FREE_PAGE_PROMPT_VERSION}`,
          checkReport: {
            checks: verdict.checks,
            // 越界只记录、不拦出卡；供影子阶段离线复核。
            outOfBounds: verdict.outOfBounds,
            llmCalls: calls,
            durationMs: Date.now() - started,
            tokens: spend.tokens,
          } satisfies FreePageCheckReport,
        })
        return {
          ok: true,
          artifactId,
          title: verdict.page.title,
          stageCount: verdict.stageCount,
          reused: false,
          llmCalls: calls,
          tokens: spend.tokens,
          durationMs: Date.now() - started,
        }
      } catch (error) {
        if (error instanceof FreePageBrowserUnavailableError) {
          // 拍板 #4：起不了浏览器等于冒烟不过。重写也解决不了环境问题，直接留档放弃，不再花重写调用。
          return {
            ok: false,
            llmCalls: calls,
            reason: `起不了无头浏览器，翻幕冒烟做不了：${error.message}`,
            failReason: 'ATTEMPTS_EXHAUSTED',
          }
        }
        // 走到这里的是模型调用抛错（超时、供应商拒答、回的不是 JSON）或调用超预算；产物留在
        // GENERATING，停过了 TTL 自然会被重新认领。对孩子只分「试了太多次」和「暂时不可用」。
        return {
          ok: false,
          llmCalls: calls,
          reason: `自由页没做成：${error instanceof Error ? error.message : String(error)}`,
          failReason: error instanceof BudgetExceeded ? 'ATTEMPTS_EXHAUSTED' : 'UNAVAILABLE',
        }
      }
    },
  }
}

/** 一次检查的全部结果：检查项明细（进 checkReport）加不通过的条目（退回模型改）。 */
interface AnswerCheck {
  checks: FreePageCheckReport['checks']
  issues: string[]
  page: { html: string; title: string }
  stageCount: number
  outOfBounds: FreePageCheckReport['outOfBounds']
}

/** 静态检查 + 逐幕实跑 + 结论核对。runner 起不了浏览器会抛 FreePageBrowserUnavailableError（判不过）。 */
async function checkAnswer(answer: FreePageAnswer, solved: unknown, verifiedValues: VerifiedFinal[], runner: FreePageRunner): Promise<AnswerCheck> {
  const page = pageOf(answer)
  const checks: FreePageCheckReport['checks'] = []
  const issues: string[] = []

  const shapeErrors = shapeChecks(answer)
  checks.push({ name: 'shape', pass: shapeErrors.length === 0 })
  issues.push(...shapeErrors)

  const staticErrors = staticChecks(answer.html)
  checks.push({ name: 'static', pass: staticErrors.length === 0 })
  issues.push(...staticErrors)

  let runtime: FreePageRuntime | null = null
  if (shapeErrors.length === 0 && staticErrors.length === 0) {
    // 页面根本不成形状时不进浏览器，省得起不起得来都白跑；facts 由程序注进页面（研究的口径）。
    runtime = await runner(injectFacts(page.html, answer.facts))
    const combined = combineChecks(answer, runtime)
    checks.push({ name: 'runtime', pass: combined.ok, detail: combined.ok ? undefined : combined.errors.join('；') })
    issues.push(...combined.errors)
  }

  const mathVerdict = verifyPageMath(answer.facts, verifiedValues)
  checks.push({ name: 'math', pass: mathVerdict.ok, detail: mathVerdict.ok ? undefined : mathVerdict.issues.join('；') })
  if (!mathVerdict.ok) {
    issues.push(...mathVerdict.issues)
  }

  const cross = compareWithSolver(answer.facts, solved)
  checks.push({ name: 'cross', pass: cross.verdict !== 'DISAGREE', detail: cross.verdict === 'UNKNOWN' ? `比对不了：${cross.reason ?? ''}` : cross.verdict })
  if (cross.verdict === 'DISAGREE') {
    // 重写反馈不传独立解题的答案数值，避免模型直接抄答案。
    issues.push('页面结论与独立解题不一致，请重新核对题面及最终结果清单')
  }

  return {
    checks,
    issues,
    page,
    stageCount: runtime?.stageCount ?? 0,
    outOfBounds: (runtime?.stages ?? []).flatMap((stage) =>
      (stage.outOfBounds ?? []).map((what) => ({ stage: stage.index + 1, what })),
    ),
  }
}

/** 检查不过就按拍板重写一次（最多 3 次调用，不做自动局部修改）；再不过把理由留档后放弃。 */
async function settle(
  firstCheck: AnswerCheck,
  firstAnswer: FreePageAnswer,
  solved: unknown,
  verifiedValues: VerifiedFinal[],
  runner: FreePageRunner,
  countedAsk: (tag: FreePagePromptTag, input: Record<string, unknown>) => Promise<unknown>,
  problemText: string,
  artifacts: FreePageArtifactStore,
  artifactId: string,
): Promise<{ kind: 'fail'; issues: string[] } | { kind: 'pass'; page: { html: string; title: string }; stageCount: number; checks: FreePageCheckReport['checks']; outOfBounds: FreePageCheckReport['outOfBounds'] }> {
  if (firstCheck.issues.length === 0) {
    return { kind: 'pass', page: firstCheck.page, stageCount: firstCheck.stageCount, checks: firstCheck.checks, outOfBounds: firstCheck.outOfBounds }
  }
  const resultTargets = verifiedValues.map(({ resultId, label }) => ({ resultId, label }))
  const repairedRaw = await countedAsk('rewrite', repairInput(problemText, firstAnswer as Record<string, unknown>, firstCheck.issues, resultTargets))
  const repaired = asWriteAttempt(repairedRaw)
  if (repaired.kind === 'not-visualizable') {
    const issues = [`重写后模型判断不适合做动画：${repaired.reason}`]
    await artifacts.markAbandoned(artifactId, issues)
    return { kind: 'fail', issues }
  }
  const finalCheck = await checkAnswer(repaired.answer, solved, verifiedValues, runner)
  if (finalCheck.issues.length > 0) {
    await artifacts.markAbandoned(artifactId, finalCheck.issues)
    return { kind: 'fail', issues: finalCheck.issues }
  }
  return { kind: 'pass', page: finalCheck.page, stageCount: finalCheck.stageCount, checks: finalCheck.checks, outOfBounds: finalCheck.outOfBounds }
}
