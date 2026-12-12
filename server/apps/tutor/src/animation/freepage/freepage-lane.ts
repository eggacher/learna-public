/**
 * 自由页道（S23）的编排：独立解题 → 写页面 → 静态检查 → 逐幕实跑 → 结论核对 → 落产物。
 *
 * 这条道自带指纹命名空间（free-page 道、模型名、提示版本）和产物仓交互
 * （认领/就绪/放弃都在这里做），动画管线只管触发条件和档位，拿到 artifactId 去组视图。
 * 每次最多 4 次模型调用（解题、核对不过重解一次、写页面、必要时重写一次）。
 * 进度按 S34 是一张步骤列表：解题 → 写页面 → 跑页面 → 核对结论，每步有进行中/完成/没通过。
 * 检查与重写的细节在 answer-check.ts，独立解题与重解在 independent-solve.ts；
 * 逐幕实跑的 runner 由调用方给：真实实现是无头浏览器（步 4 接入），单测与替身给脚本化 runner。
 */
import type { TutorAnimationFailReason } from '@learna/contracts'
import { ignoreProgress, type ReportAnimationProgress } from '../pipeline/progress'
import { createStepTracker } from '../pipeline/step-tracker'
import { sceneFingerprint } from '../fingerprint'
import type { ArtifactKind, ArtifactStorePort, FreePageCheckReport, FreePageReadyPage } from '../artifact-store'
import { writeAndCheck } from './answer-check'
import { solveIndependently } from './independent-solve'
import { FREE_PAGE_PROMPT_VERSION, type FreePageAsk } from './prompts'
import type { FreePageRunner } from './runtime-checks'
import { renderFreePageShellHtml } from './free-page-shell'

/** 卡与产物的 model 取值（步 1 定稿）。 */
export const FREE_PAGE_MODEL = 'free-page'

/**
 * 一次生成最多问模型几次（S34 拍板）：解题 1 次、核对不过重解 1 次、写页面 1 次、必要时重写 1 次。
 * 不做自动局部修改，重写也只整页重写一次。
 */
export const FREE_PAGE_CALL_BUDGET = 4

export interface FreePageLanePort {
  /**
   * 一次尝试的全过程。problemText 是解析出的题目（进页面、算指纹）。
   * report 按步骤上报（S34）：解题、写页面、跑页面、核对结论，哪一步开始、做完、没通过就报哪一步。
   */
  generate(problemText: string, report?: ReportAnimationProgress): Promise<FreePageResult>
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
  | {
      ok: false
      llmCalls: number
      /** 内部原因：进日志和产物留档，不给孩子看。 */
      reason: string
      failReason: TutorAnimationFailReason
      /** 能直接给孩子看的那一句（S34 拍板 #2）：只有「模型判断这道题算不了」时带，与 reason 分开传，免得下游再从文案里剥。 */
      failDetail?: string
    }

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

export function createFreePageLane(
  ask: FreePageAsk,
  artifacts: FreePageArtifactStore,
  runner: FreePageRunner,
  modelName: string,
): FreePageLanePort {
  return {
    async generate(problemText, report = ignoreProgress) {
      const started = Date.now()
      let calls = 0
      const steps = createStepTracker(report)
      // token 用量放持有者对象里：闭包里赋值，直接用 let 会被 TS 收窄成 null。
      const spend: { tokens: { prompt: number; completion: number } | null } = { tokens: null }
      const countedAsk: FreePageAsk = async (tag, input) => {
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

        await steps.setStep('SOLVE', 'RUNNING')
        const solveOutcome = await solveIndependently(countedAsk, problemText)
        if (solveOutcome.kind !== 'solved') {
          await steps.setStep('SOLVE', 'FAILED')
          await artifacts.markAbandoned(artifactId, solveOutcome.issues)
          if (solveOutcome.kind === 'unsolvable') {
            return { ok: false, llmCalls: calls, reason: `这道题算不出结果：${solveOutcome.reason}`, failReason: 'UNSOLVABLE', failDetail: solveOutcome.reason }
          }
          return { ok: false, llmCalls: calls, reason: `没能把这道题算对：${solveOutcome.issue}`, failReason: 'SOLVE_MISMATCH' }
        }
        await steps.setStep('SOLVE', 'DONE', solveOutcome.values.length)

        const outcome = await writeAndCheck({
          ask: countedAsk,
          problemText,
          solved: solveOutcome,
          runner,
          steps,
          abandon: (issues) => artifacts.markAbandoned(artifactId, issues),
        })
        if (outcome.kind === 'not-visualizable') {
          return { ok: false, llmCalls: calls, reason: outcome.reason, failReason: 'NOT_SUPPORTED' }
        }
        if (outcome.kind === 'fail') {
          return { ok: false, llmCalls: calls, reason: `自由页没通过检查：${outcome.issues.join('；')}`, failReason: 'ATTEMPTS_EXHAUSTED' }
        }

        // 出卡：外壳包好页面存快照（App 加载的是外壳），pageSource 留模型原始页面（权威数据）。
        await artifacts.markReadyFreePage(artifactId, fingerprint, renderFreePageShellHtml({
          title: outcome.page.title,
          problemText,
          pageHtml: outcome.page.html,
        }), {
          source: outcome.page.html,
          title: outcome.page.title,
          stageCount: outcome.stageCount,
          promptVersion: FREE_PAGE_PROMPT_VERSION,
          modelVersion: `${modelName}@${FREE_PAGE_PROMPT_VERSION}`,
          checkReport: {
            checks: outcome.checks,
            // 越界只记录、不拦出卡；供影子阶段离线复核。
            outOfBounds: outcome.outOfBounds,
            llmCalls: calls,
            durationMs: Date.now() - started,
            tokens: spend.tokens,
          } satisfies FreePageCheckReport,
        })
        return {
          ok: true,
          artifactId,
          title: outcome.page.title,
          stageCount: outcome.stageCount,
          reused: false,
          llmCalls: calls,
          tokens: spend.tokens,
          durationMs: Date.now() - started,
        }
      } catch (error) {
        await steps.failRunningStep()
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
