/**
 * Planner 端口（S18 拍板 #5 双层思考的上层）：一次结构化输出，产分幕大纲 + 每幕断言意向。
 *
 * Planner 只回答三件事：这题适不适合动画（否决权在这）、用哪个模型/参数
 * （命中模板就走快道）、分几幕每幕讲什么。数值与命令是 Executor 的事，
 * 大纲里不许出现具体计算结果——防止模型在计划阶段就开始编数。
 */
import type { SceneScript } from '@learna/contracts'

export const ANIMATION_PLANNER = Symbol('TUTOR_ANIMATION_PLANNER')

export interface PlannerInput {
  problemText: string
  /** 对话只用于解析当前题目，不直接写入共享动画产物。 */
  conversation?: { role: 'CHILD' | 'ASSISTANT'; text: string }[]
}

/** 幕大纲：Executor 的执行单位。assertSpecs 是断言意向（描述性），落地成 contracts 的 SceneAssertion。 */
export interface StageOutline {
  /** 幕的语义 ID，如 s0-explore；必须全脚本唯一 */
  id: string
  /** 口语讲解词（A′→A 撇、P*→P 星、念乘/加），≤80 字 */
  narration: string
  /** 这一幕要「把什么变成什么」的可读描述，Executor 据此产命令 */
  intent: string
  /** 幕内断言意向（如「换完后脚数等于题面脚数」），由 Executor 落成可执行断言 */
  assertSpecs: string[]
}

export interface PlannerPlan {
  /** 多轮对话中解析出的当前题面；无法确定时应否决，不编造条件。 */
  resolvedProblemText?: string
  /** 没有明确原题时由规划器选择示例，展示层必须标明。 */
  isExample?: boolean
  /** 模板命中：model 为 chicken-rabbit / general-horse 且 params 有效时直接走快道 */
  templateModel: string | null
  templateParams: Record<string, number>
  /** 否决：不适合动画（几何/代数之外、需要多图、纯概念题等），出兜底梯 */
  rejected: boolean
  rejectReason: string | null
  /** 模板未命中时的分幕大纲（≤6 幕，拍板 #8） */
  stageOutlines: StageOutline[]
  /** 画布参数建议（宽高、常量坐标等），Executor 自由取用 */
  canvasNotes: string | null
  modelVersion: string
}

export interface PlannerPort {
  plan(input: PlannerInput): Promise<PlannerPlan | null>
}

/** 组装 SceneScript 的收口校验：大纲转脚本后统一走这里再进 Verifier。 */
export function planLooksSane(plan: PlannerPlan): string[] {
  const problems: string[] = []
  if (plan.rejected) return problems
  if (!plan.templateModel && plan.stageOutlines.length === 0) problems.push('既无模板命中也无分幕大纲')
  if (plan.stageOutlines.length > 6) problems.push(`大纲 ${plan.stageOutlines.length} 幕超过上限 6`)
  const ids = new Set<string>()
  for (const outline of plan.stageOutlines) {
    if (ids.has(outline.id)) problems.push(`幕 ID 重复：${outline.id}`)
    ids.add(outline.id)
    if (!outline.narration || outline.narration.length > 80) problems.push(`幕 ${outline.id} 讲解词缺或超 80 字`)
  }
  return problems
}

/** SceneScript 供 Executor 参考的形状（避免循环依赖 contracts 之外的细节）。 */
export type SceneScriptShape = SceneScript
