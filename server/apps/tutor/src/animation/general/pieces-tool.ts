/**
 * 矩形剪拼工具（S18 通用道）：模型提剪法、决定怎么分行叠放；坐标、方向、是否拼成全由算核求出并核验。
 *
 * 每一步都把实际结果交回模型（空操作、变差、不合法都说明原因），有限次数内做不成就如实返回做不成。
 * 「计划」只是提议、不否决：成不成由执行和核验说话（研究里它两次把能做的题判成做不了）。
 * 制作进度（拍板 #17）只报阶段和算核收下的动作数：被退回的动作不算一步，免得孩子看到一步随后又被推翻。
 */
import { cutCountOf, gridPicture, runGridActions, type GridAction, type GridSize } from './grid-kernel'
import { type Checked } from './checked'
import { type GeneralFailureStage } from './failure'
import { ignoreProgress, type ReportAnimationProgress } from '../pipeline/progress'
import { describePieces } from './pieces-layout'
import { MAX_RESETS, arrangePieces, cutHints, readCut, resetPaper, sameCut, stepOnce } from './pieces-steps'
import { isRecord, readIndex, readText, unwrapAnswer, type GeneralAsk } from './prompts'
import type { PiecesRequest } from './request'

/** 没做成时带 stage：原因分类由通用道按环节定（见 failure.ts），这里不重复判断。 */
export type PiecesOutcome =
  | { ok: true; actions: GridAction[]; resets: number }
  | { ok: false; stage: GeneralFailureStage; reason: string }

const MAX_PLAN_ATTEMPTS = 3
const STEP_BUDGET = 14
/** 连续多少步摆放没有进展就强制停下，避免原地重放把步数耗尽 */
const STALL_LIMIT = 3
export async function solvePieces(
  ask: GeneralAsk,
  request: PiecesRequest,
  report: ReportAnimationProgress = ignoreProgress,
): Promise<PiecesOutcome> {
  const { source, target } = request
  const area = (size: GridSize) => size.width * size.height
  if (area(source) !== area(target)) {
    return { ok: false, stage: 'REQUEST', reason: `面积不等：原纸 ${area(source)} 格，目标 ${area(target)} 格，不添纸不叠纸拼不成` }
  }
  if (source.width === target.width && source.height === target.height) {
    return { ok: false, stage: 'REQUEST', reason: '原纸本来就是目标，用不着剪拼' }
  }
  if (request.cuts === 0) {
    return { ok: false, stage: 'REQUEST', reason: '不许剪的话，一张纸的形状变不了' }
  }
  const plan = await proposeCuts(ask, request, report)
  if (!plan.ok) {
    return { ok: false, stage: 'PLAN', reason: `计划不成立：${plan.reason}` }
  }
  return executePlan(ask, request, plan.value, report)
}

async function proposeCuts(
  ask: GeneralAsk,
  request: PiecesRequest,
  report: ReportAnimationProgress,
): Promise<Checked<Record<string, unknown>>> {
  await report({ phase: 'PLANNING' })
  let lastError = ''
  for (let tries = 0; tries < MAX_PLAN_ATTEMPTS; tries++) {
    const answer = unwrapAnswer(
      await ask('pieces-plan', {
        题目: request.question,
        原纸: { 横: request.source.width, 竖: request.source.height },
        目标: { 横: request.target.width, 竖: request.target.height },
        最多剪刀数: request.cuts,
        上次错误: lastError,
      }),
    )
    if (isRecord(answer) && answer.feasible === false) {
      const why = readText(answer.why, 120) || '没有说明原因'
      return { ok: true, value: { 备注: `有人认为可能做不到：${why}。可以换个思路试，确实做不出再停。` } }
    }
    const cuts = isRecord(answer) && Array.isArray(answer.cuts) ? answer.cuts : []
    const valid =
      isRecord(answer) &&
      cuts.length >= 1 &&
      cuts.length <= request.cuts &&
      cuts.every((cut) => isRecord(cut) && typeof cut.id === 'string' && (cut.axis === 'x' || cut.axis === 'y') && readIndex(cut.at) !== null) &&
      readText(answer.arrangement, 120).length > 0
    if (valid && isRecord(answer)) {
      // 只报刀数这个校验过的数：模型写的「怎么摆」是提议，可能被后面的执行推翻，不给孩子看。
      await report({ phase: 'PLANNING', plannedCuts: cuts.length })
      return { ok: true, value: { 建议的剪法: cuts } }
    }
    lastError = `cuts 要列出 1 到 ${request.cuts} 刀，每刀写 id、axis 和整数 at；arrangement 要说明剪开后每块放到哪里`
  }
  return { ok: false, reason: lastError }
}

async function executePlan(
  ask: GeneralAsk,
  request: PiecesRequest,
  proposal: Record<string, unknown>,
  report: ReportAnimationProgress,
): Promise<PiecesOutcome> {
  const { source, target } = request
  const actions: GridAction[] = []
  // 这一遍里算核收下的动作数（进度用）；从头再来后重新数。
  let acceptedSteps = 0
  let state = runGridActions(source, target, actions)
  let lastStep = '（还没有动作）'
  let stalled = 0
  let resets = 0
  let stopReason = ''
  let previousFirstCut: GridAction | null = null
  for (let step = 0; step < STEP_BUDGET && !state.exact; step++) {
    const raw = unwrapAnswer(
      await ask('pieces-act', {
        题目: request.question,
        计划: proposal,
        碎片: describePieces(state.pieces),
        观察: {
          目标: { 横: target.width, 竖: target.height, 格数: target.width * target.height },
          盖住: state.covered,
          空缺: state.holes,
          重叠: state.overlap,
          越界: state.outside,
          目标区域俯视: gridPicture(state.pieces, target) === null ? undefined : { 从上到下每行: gridPicture(state.pieces, target) },
          上一步: lastStep,
          连续没有进展: stalled,
          还可以剪: request.cuts - cutCountOf(actions),
          还可以从头再来: MAX_RESETS - resets,
          剩余步数: STEP_BUDGET - step,
        },
      }),
    )
    if (!isRecord(raw)) {
      lastStep = '这不是一个动作。每次只提交一个动作对象。'
      stalled += 1
    } else if (raw.stop === true || raw.op === 'stop') {
      stopReason = `模型停下：${readText(raw.why, 120) || '没有说明原因'}`
      break
    } else if (raw.op === 'reset') {
      const outcome = resetPaper(resets, state, actions, request)
      resets = outcome.resets
      previousFirstCut = outcome.previousFirstCut
      lastStep = outcome.lastStep
      if (outcome.restarted) {
        stalled = 0
        state = runGridActions(source, target, actions)
        acceptedSteps = 0
        // 重来前的「打算剪几刀」「第几步」都不作数了：报一次重来，把旧进度盖掉。
        await report({ phase: 'RETRYING' })
      } else {
        stalled += 1
      }
    } else if (raw.op === 'arrange') {
      const outcome = arrangePieces(raw, request, actions, state)
      if (outcome.applied) {
        actions.push(...outcome.placements)
        state = outcome.next
        lastStep = '整体摆法刚好盖住了目标，也满足题目的要求。'
        acceptedSteps += 1
        await report({ phase: 'ACTING', step: acceptedSteps })
      } else {
        lastStep = outcome.feedback
        stalled += 1
      }
    } else if (raw.op === 'split' || raw.op === 'place') {
      // 重来后第一刀还和上一遍一样：不执行，直接告诉它换位置（真实回放里它三次都原地重剪）。
      const firstCutOfThisAttempt = raw.op === 'split' && actions.length === 0 ? readCut(raw) : null
      if (firstCutOfThisAttempt?.ok && sameCut(firstCutOfThisAttempt.value, previousFirstCut)) {
        lastStep = `这一遍又在 ${raw.id} 上 ${raw.axis}=${raw.at} 剪，和上一遍一样，结果不会变。换一个位置试试。${cutHints(request, state)}`
        continue
      }
      if (firstCutOfThisAttempt?.ok) {
        previousFirstCut = null
      }
      const outcome = stepOnce(raw, request, actions, state)
      if (outcome.accepted) {
        actions.push(outcome.action)
        state = outcome.next
        // 原地不动的摆放算核会收下，但画面没变：不算一步，免得孩子看到步数在涨、动画却没动。
        if (outcome.changed) {
          acceptedSteps += 1
          await report({ phase: 'ACTING', step: acceptedSteps })
        }
      }
      lastStep = outcome.feedback
      stalled = outcome.progressed ? 0 : stalled + (raw.op === 'place' ? 1 : 0)
    } else {
      lastStep = `不认识的动作「${readText(raw.op, 20)}」`
      stalled += 1
    }
    if (!state.exact && stalled >= STALL_LIMIT) {
      stopReason = `连续 ${STALL_LIMIT} 步摆放没有进展`
      break
    }
  }
  if (state.exact) {
    return { ok: true, actions, resets }
  }
  return { ok: false, stage: 'EXECUTION', reason: `没拼成：${stopReason || '步数用完'}` }
}

