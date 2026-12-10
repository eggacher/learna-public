/**
 * 通用演示道（S18 通用道）的编排：读题 → 工具核验 → 场景脚本 → 过验证器。只交出核验通过的脚本。
 *
 * 存储、同题复用、出卡都在动画管线里，这里不管。模型调用有硬上限；做不成、读不出题、
 * 模型不可用都如实返回原因和归类，不硬凑一张卡。
 * 制作进度（拍板 #17）只报阶段码：等模型之前报一次，不带模型的原话和计划说明。
 */
import type { SceneScript, TutorAnimationFailReason } from '@learna/contracts'
import { sceneFingerprint } from '../template-registry'
import { ignoreProgress, type ReportAnimationProgress } from '../pipeline/progress'
import { verifyScript } from '../pipeline/verify'
import { FAIL_REASON_BY_STAGE } from './failure'
import { type PiecesRequest, chooseDemonstration, type WedgesRequest } from './request'
import { solvePieces } from './pieces-tool'
import { solveWedges } from './wedges-tool'
import { GENERAL_PIECES_MODEL, buildPiecesScript } from './pieces-scene'
import { GENERAL_WEDGES_MODEL, buildWedgesScript } from './wedges-scene'
import type { GeneralAsk } from './prompts'

export const GENERAL_LANE = Symbol('TUTOR_GENERAL_LANE')

/** 做不成时带原因归类：给孩子看哪句话由它定（拍板 #17），原因原文只进日志。 */
export type GeneralResult =
  | { script: SceneScript; calls: number; reason: null; failReason: null }
  | { script: null; calls: number; reason: string; failReason: TutorAnimationFailReason }

export interface GeneralLanePort {
  /**
   * 一次尝试的全过程：读题、执行、核验、出脚本。problemText 是解析出的题目（进脚本、算指纹）；
   * originalText 是孩子的原话，只给读题参考——「用动画讲解圆面积」去掉请求词后只剩一个标题，模型会嫌信息不够。
   * report 在等模型之前报制作进度（拍板 #17），不需要进度的调用方可以不传。
   */
  generate(problemText: string, originalText?: string, report?: ReportAnimationProgress): Promise<GeneralResult>
}

/** 这条道允许尝试的演示种类；其余种类读到也不做。 */
export type GeneralKind = 'pieces' | 'wedges'

export const GENERAL_KINDS: readonly GeneralKind[] = ['pieces', 'wedges']

/**
 * 一次生成最多问模型几次，与旧梯的上限一致：读题最多 3 次、剪法最多 3 次、执行最多 14 步。
 * 真实回放里有一题重来两次后在第 16 次才做成，16 不够。
 */
export const GENERAL_LLM_BUDGET = 20

class BudgetExceeded extends Error {}

export function createGeneralLane(ask: GeneralAsk, kinds: readonly GeneralKind[]): GeneralLanePort {
  return {
    async generate(problemText, originalText, report = ignoreProgress) {
      let calls = 0
      const counted: GeneralAsk = async (tag, input) => {
        if (calls >= GENERAL_LLM_BUDGET) {
          throw new BudgetExceeded(`通用演示的模型调用超过 ${GENERAL_LLM_BUDGET} 次`)
        }
        calls += 1
        return ask(tag, input)
      }
      try {
        return await run(counted, kinds, problemText, originalText ?? problemText, report, () => calls)
      } catch (error) {
        // 走到这里的是模型调用抛错（超时、供应商拒答、回的不是 JSON）或调用超预算；原因原文进日志，
        // 对孩子只分「试了太多次」和「暂时不可用」两种。
        return {
          script: null,
          calls,
          reason: `通用演示没做成：${error instanceof Error ? error.message : String(error)}`,
          failReason: error instanceof BudgetExceeded ? 'ATTEMPTS_EXHAUSTED' : 'UNAVAILABLE',
        }
      }
    },
  }
}

async function run(
  ask: GeneralAsk,
  kinds: readonly GeneralKind[],
  problemText: string,
  originalText: string,
  report: ReportAnimationProgress,
  calls: () => number,
): Promise<GeneralResult> {
  await report({ phase: 'READING' })
  const request = await chooseDemonstration(ask, problemText, originalText)
  if (request.kind === 'none') {
    return { script: null, calls: calls(), reason: `不属于能演示的两类题：${request.reason}`, failReason: 'NOT_SUPPORTED' }
  }
  if (!kinds.includes(request.kind)) {
    return { script: null, calls: calls(), reason: `「${request.kind}」这种演示没有开启`, failReason: 'NOT_SUPPORTED' }
  }
  const attempt = request.kind === 'pieces'
    ? await piecesScene(ask, request, problemText, report)
    : await wedgesScene(ask, request, problemText, report)
  if ('reason' in attempt) {
    return { script: null, calls: calls(), reason: attempt.reason, failReason: attempt.failReason }
  }
  const script = attempt.script
  const problems = verifyScript(script)
  if (problems.length > 0) {
    return {
      script: null,
      calls: calls(),
      reason: `生成的场景脚本没过验证器：${problems.join('；')}`,
      failReason: 'ATTEMPTS_EXHAUSTED',
    }
  }
  return { script, calls: calls(), reason: null, failReason: null }
}

type SceneAttempt = { script: SceneScript } | { reason: string; failReason: TutorAnimationFailReason }

async function piecesScene(
  ask: GeneralAsk,
  request: PiecesRequest,
  problemText: string,
  report: ReportAnimationProgress,
): Promise<SceneAttempt> {
  const solved = await solvePieces(ask, request, report)
  if (!solved.ok) {
    return { reason: `矩形剪拼没做成：${solved.reason}`, failReason: FAIL_REASON_BY_STAGE[solved.stage] }
  }
  return { script: buildPiecesScript(solved, request, sceneFingerprint(GENERAL_PIECES_MODEL, problemText)) }
}

async function wedgesScene(
  ask: GeneralAsk,
  request: WedgesRequest,
  problemText: string,
  report: ReportAnimationProgress,
): Promise<SceneAttempt> {
  const solved = await solveWedges(ask, request, report)
  if (!solved.ok) {
    return { reason: `分块重排没做成：${solved.reason}`, failReason: FAIL_REASON_BY_STAGE[solved.stage] }
  }
  return { script: buildWedgesScript(solved, problemText, sceneFingerprint(GENERAL_WEDGES_MODEL, problemText)) }
}
