/**
 * 写页面之后的检查与重写（S23 步 3 的乙档核对；S34 起步骤表的中间三步也在这里报）：
 * 写页面 → 跑页面 → 核对结论，每一步对应一组检查；哪一步没通过，就带着问题整页重写一次，
 * 再不过就留档放弃。
 *
 * 检查规则本身在 static-checks / runtime-checks / math-verification / cross-check 里，这里只管顺序、重写和步骤表。
 * 步骤表只说真话：没拿到页面、页面不成形就停在「写页面」，页面跑不起来就停在「跑页面」，
 * 结论对不上才是「核对」没通过。重写等于从头再写，写页面之后的步骤作废重来。
 */
import type { TutorAnimationStepKey } from '@learna/contracts'
import type { FreePageCheckReport } from '../artifact-store'
import type { StepTracker } from '../pipeline/step-tracker'
import { compareWithSolver } from './cross-check'
import { verifyPageMath, type VerifiedFinal } from './math-verification'
import { repairInput, writeInput, type FinalResultTarget, type FreePageAsk } from './prompts'
import { combineChecks, injectFacts, type FreePageRunner, type FreePageRuntime } from './runtime-checks'
import { staticChecks, shapeChecks, type FreePageAnswer } from './static-checks'
import { asWriteAttempt } from './write-answer'

/** 写页面并检查所需的上下文：都在编排里备好，这里只管顺序、重写和步骤表。 */
export interface WriteAndCheckInput {
  ask: FreePageAsk
  problemText: string
  /** 已通过核对的独立解题：answer 用来比对页面结论，values 是最终结果清单。 */
  solved: { answer: unknown; values: VerifiedFinal[] }
  runner: FreePageRunner
  steps: StepTracker
  /** 放弃时把原因留档。 */
  abandon: (issues: string[]) => Promise<void>
}

export type WriteOutcome =
  | { kind: 'not-visualizable'; reason: string }
  | { kind: 'fail'; issues: string[] }
  | {
      kind: 'pass'
      page: { html: string; title: string }
      stageCount: number
      checks: FreePageCheckReport['checks']
      outOfBounds: FreePageCheckReport['outOfBounds']
    }

/** 一次检查的全部结果：检查项明细（进 checkReport）加不通过的条目（退回模型改）。 */
interface AnswerCheck {
  checks: FreePageCheckReport['checks']
  issues: string[]
  page: { html: string; title: string }
  stageCount: number
  outOfBounds: FreePageCheckReport['outOfBounds']
}

/**
 * 一版页面的检查结论。firstFailing 是第一处没通过的步骤；重写之前先不出「没通过」的结论，
 * 那一步保持进行中——重写期间孩子看到的应该是这一步还在做。
 */
interface AttemptVerdict {
  firstFailing: TutorAnimationStepKey | null
  check: AnswerCheck
}

/** 挑出检查通过后要用的页面信息；html/title/幕数在检查全过时一定有效。 */
function pageOf(answer: FreePageAnswer): { html: string; title: string } {
  return { html: typeof answer.html === 'string' ? answer.html : '', title: typeof answer.title === 'string' ? answer.title : '' }
}

function toPassOutcome(check: AnswerCheck): WriteOutcome {
  return { kind: 'pass', page: check.page, stageCount: check.stageCount, checks: check.checks, outOfBounds: check.outOfBounds }
}

/**
 * 检查一版页面，边查边报步骤。三步各看一组检查：写页面看形状与静态检查，跑页面看运行时检查，
 * 核对结论看算式复算与独立解题比对。通过一步才报下一步；没通过的那一步留在「进行中」。
 * runner 起不了浏览器会抛 FreePageBrowserUnavailableError（判不过）。
 */
async function checkOnePage(
  answer: FreePageAnswer,
  solved: WriteAndCheckInput['solved'],
  runner: FreePageRunner,
  steps: StepTracker,
): Promise<AttemptVerdict> {
  const checks: FreePageCheckReport['checks'] = []
  const issues: string[] = []
  const page = pageOf(answer)
  let runtime: FreePageRuntime | null = null
  const verdict = (firstFailing: TutorAnimationStepKey | null): AttemptVerdict => {
    return {
      firstFailing,
      check: {
        checks,
        issues,
        page,
        stageCount: runtime?.stageCount ?? 0,
        outOfBounds: (runtime?.stages ?? []).flatMap((stage) =>
          (stage.outOfBounds ?? []).map((what) => ({ stage: stage.index + 1, what })),
        ),
      },
    }
  }

  const shapeErrors = shapeChecks(answer)
  checks.push({ name: 'shape', pass: shapeErrors.length === 0 })
  issues.push(...shapeErrors)
  const staticErrors = staticChecks(answer.html)
  checks.push({ name: 'static', pass: staticErrors.length === 0 })
  issues.push(...staticErrors)
  const pageWellFormed = shapeErrors.length === 0 && staticErrors.length === 0
  if (!pageWellFormed) {
    // 页面根本不成形状时不进浏览器，省得起不起得来都白跑。
    return verdict('WRITE')
  }
  await steps.setStep('WRITE', 'DONE')

  await steps.setStep('RENDER', 'RUNNING')
  // facts 由程序注进页面（研究的口径）。
  runtime = await runner(injectFacts(page.html, answer.facts))
  const runtimeCheck = combineChecks(answer, runtime)
  checks.push({ name: 'runtime', pass: runtimeCheck.ok, detail: runtimeCheck.ok ? undefined : runtimeCheck.errors.join('；') })
  issues.push(...runtimeCheck.errors)
  // 报错、空幕、没有翻幕接口是「跑页面」没通过；跑得起来只是没把结论说出口，留给下一步「核对结论」。
  const pageRan = runtimeCheck.errors.length === runtimeCheck.conclusionErrors.length
  if (!pageRan) {
    return verdict('RENDER')
  }
  await steps.setStep('RENDER', 'DONE', runtime.stageCount ?? 0)

  await steps.setStep('CHECK', 'RUNNING')
  const mathVerdict = verifyPageMath(answer.facts, solved.values)
  checks.push({ name: 'math', pass: mathVerdict.ok, detail: mathVerdict.ok ? undefined : mathVerdict.issues.join('；') })
  if (!mathVerdict.ok) {
    issues.push(...mathVerdict.issues)
  }
  const cross = compareWithSolver(answer.facts, solved.answer)
  checks.push({ name: 'cross', pass: cross.verdict !== 'DISAGREE', detail: cross.verdict === 'UNKNOWN' ? `比对不了：${cross.reason ?? ''}` : cross.verdict })
  if (cross.verdict === 'DISAGREE') {
    // 重写反馈不传独立解题的答案数值，避免模型直接抄答案。
    issues.push('页面结论与独立解题不一致，请重新核对题面及最终结果清单')
  }
  const conclusionsMatch = runtimeCheck.ok && mathVerdict.ok && cross.verdict !== 'DISAGREE'
  return verdict(conclusionsMatch ? null : 'CHECK')
}

export async function writeAndCheck(input: WriteAndCheckInput): Promise<WriteOutcome> {
  const { ask, problemText, solved, runner, steps, abandon } = input
  const resultTargets: FinalResultTarget[] = solved.values.map(({ resultId, label }) => ({ resultId, label }))

  await steps.setStep('WRITE', 'RUNNING')
  // 不传解题 value/formula；名称来自解题模型，仍可能间接包含信息。
  const first = asWriteAttempt(await ask('write', writeInput(problemText, resultTargets)))
  if (first.kind === 'not-visualizable') {
    await steps.setStep('WRITE', 'FAILED')
    await abandon([`模型判断不适合做动画：${first.reason}`])
    return { kind: 'not-visualizable', reason: first.reason }
  }
  const firstAttempt = await checkOnePage(first.answer, solved, runner, steps)
  if (firstAttempt.firstFailing === null) {
    await steps.setStep('CHECK', 'DONE')
    return toPassOutcome(firstAttempt.check)
  }

  // 核对不过就按拍板整页重写一次，不做自动局部修改。重写等于从头再写：写页面之后的步骤作废重来。
  await steps.restartFrom('WRITE')
  const rewritten = asWriteAttempt(await ask('rewrite', repairInput(problemText, first.answer as Record<string, unknown>, firstAttempt.check.issues, resultTargets)))
  if (rewritten.kind === 'not-visualizable') {
    const issues = [`重写后模型判断不适合做动画：${rewritten.reason}`]
    await steps.setStep('WRITE', 'FAILED')
    await abandon(issues)
    return { kind: 'fail', issues }
  }
  const finalAttempt = await checkOnePage(rewritten.answer, solved, runner, steps)
  if (finalAttempt.firstFailing !== null) {
    await steps.setStep(finalAttempt.firstFailing, 'FAILED')
    await abandon(finalAttempt.check.issues)
    return { kind: 'fail', issues: finalAttempt.check.issues }
  }
  await steps.setStep('CHECK', 'DONE')
  return toPassOutcome(finalAttempt.check)
}
