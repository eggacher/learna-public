/**
 * 分块重排工具（S18 通用道）：模型只声明哪两条边贴合、哪条边保持水平、往哪边推进；
 * 每块的位置由算核解算，接缝逐条核验。贴边方式不成立就把原因交回去重选，有限次数内仍不成就如实返回做不成。
 */
import { inspectStrip, joinPieces, sectorSkeleton, type WedgePose } from './wedge-kernel'
import { type Checked, checkedOf } from './checked'
import { type GeneralFailureStage } from './failure'
import { ignoreProgress, type ReportAnimationProgress } from '../pipeline/progress'
import { isRecord, unwrapAnswer, type GeneralAsk } from './prompts'
import type { WedgesRequest } from './request'

export interface WedgeStage {
  count: number
  poses: WedgePose[]
  /** 两两贴合的接缝数；刚好是份数减一时才成立 */
  seams: number
  /** 单排的底边长与两排间距，以及它们各是半径的多少倍（讲解词用，不靠模型口算） */
  base: number
  height: number
  baseOverRadius: number
  heightOverRadius: number
}

/** 没做成时带 stage：原因分类由通用道按环节定（见 failure.ts），这里不重复判断。 */
export type WedgesOutcome =
  | { ok: true; shape: 'arc' | 'chord'; radius: number | null; stages: WedgeStage[] }
  | { ok: false; stage: GeneralFailureStage; reason: string }

const MAX_ATTEMPTS = 3

export async function solveWedges(
  ask: GeneralAsk,
  request: WedgesRequest,
  report: ReportAnimationProgress = ignoreProgress,
): Promise<WedgesOutcome> {
  if (!request.counts.every((count) => Number.isInteger(count) && count >= 4 && count <= 96 && count % 2 === 0) || request.counts.some((count, index) => index > 0 && count <= request.counts[index - 1])) {
    return { ok: false, stage: 'REQUEST', reason: '份数须是 4 到 96 的偶数，并且一级比一级多' }
  }
  const radius = request.radius ?? 1
  // 分块重排只有「选哪种贴法」这一步要等模型，对孩子来说就是在想办法。
  await report({ phase: 'PLANNING' })
  let lastError = ''
  for (let tries = 0; tries < MAX_ATTEMPTS; tries++) {
    const answer = unwrapAnswer(
      await ask('wedges', {
        题目: request.question,
        图形: request.shape === 'arc' ? '圆，外边是弧' : '正多边形，外边是直线',
        份数: request.counts,
        三条边的长度: { '0（尖端到右端）': radius, '1（外边）': 2 * radius * Math.sin(Math.PI / request.counts[0]), '2（左端到尖端）': radius },
        上次错误: lastError,
      }),
    )
    const checked: Checked<WedgeStage[]> = isRecord(answer)
      ? checkConstraints(answer, request.counts, radius)
      : { ok: false, reason: '要输出 {"joins":[…],"level":[…],"direction":1或-1}' }
    if (checked.ok) {
      return { ok: true, shape: request.shape, radius: request.radius, stages: checked.value }
    }
    lastError = checked.reason
  }
  return { ok: false, stage: 'EXECUTION', reason: `贴边方式不成立：${lastError}` }
}

function isEdgeList(value: unknown): value is number[] {
  return Array.isArray(value) && value.length > 0 && value.every((edge) => typeof edge === 'number' && Number.isInteger(edge) && edge >= 0 && edge <= 2)
}

function checkConstraints(answer: Record<string, unknown>, counts: number[], radius: number): Checked<WedgeStage[]> {
  const joins = answer.joins
  const level = answer.level
  if (!isEdgeList(joins) || !isEdgeList(level) || (answer.direction !== 1 && answer.direction !== -1)) {
    return { ok: false, reason: '要给出 joins、level（边号 0 到 2 的数组）和 direction（1 或 -1）' }
  }
  const clashing = joins.filter((edge) => level.includes(edge))
  if (clashing.length > 0) {
    return { ok: false, reason: `贴边与外边不能同号：边 ${clashing.join('、')} 不能既用来贴合又要求保持水平` }
  }
  const stages: WedgeStage[] = []
  for (const count of counts) {
    const joined = checkedOf(() => joinPieces(sectorSkeleton(count, radius), count, joins, level, answer.direction as 1 | -1))
    if (!joined.ok) {
      return { ok: false, reason: `${joined.reason}。可以贴合的边只有 joins 里的边；相邻两块要交替朝上朝下，用到的是两条不同的径向边，所以 joins 要同时包含边 0 和边 2（它们等长）` }
    }
    const observation = inspectStrip(count, radius, joined.value.poses)
    if (!observation.ok) {
      return { ok: false, reason: `按这种贴法排出来接缝对不上：${observation.reason}` }
    }
    stages.push({
      count,
      poses: joined.value.poses,
      seams: observation.paired ?? 0,
      base: observation.base ?? 0,
      height: observation.height ?? 0,
      baseOverRadius: (observation.base ?? 0) / radius,
      heightOverRadius: (observation.height ?? 0) / radius,
    })
  }
  return { ok: true, value: stages }
}
