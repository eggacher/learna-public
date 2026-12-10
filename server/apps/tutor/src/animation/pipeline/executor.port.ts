/**
 * Executor 端口（S18 拍板 #5 双层思考的下层）：每幕一个 ReAct 循环，工具接地数值后产命令。
 *
 * 执行器拿到的只有大纲（讲什么、变什么）与工具箱（怎么算），产出的命令里的
 * 每个数值都必须来自工具结果——Verifier 会用同一套算核复算，编数当场暴露。
 * 循环节流在端口实现里（每幕迭代上限），总调用预算在编排层（拍板 #8 的 ≤20）。
 */
import type { SceneAssertion, SceneStage } from '@learna/contracts'
import type { StageOutline } from './planner.port'

export const ANIMATION_EXECUTOR = Symbol('TUTOR_ANIMATION_EXECUTOR')

export interface ExecutorInput {
  problemText: string
  /** 全局参数（画布尺寸、常量坐标等） */
  canvasNotes: string | null
  stage: StageOutline
  /** 全脚本已有对象 ID（防止跨幕乱引） */
  knownFigureIds: string[]
  /** 回炉时上一轮验证的可读意见（首次执行为空） */
  feedback?: string[]
}

export interface ExecutedStage {
  stage: SceneStage
  /** 本幕 LLM 实际调用次数（预算记账） */
  llmCalls: number
  /** 断言落地失败（模型给的断言意向算不出合法断言）时的可读理由 */
  assertWarnings: string[]
}

export interface ExecutorPort {
  /** 明确不支持图形时，不启动逐幕模型循环。 */
  readonly supportsFigures?: boolean
  executeStage(input: ExecutorInput): Promise<ExecutedStage | null>
}

/** 断言意向 → 可执行断言的帮助类型：Executor 实现负责落这三种（与播放期安全网一致）。 */
export type AssertKind = 'equals' | 'integer' | 'inRange'

export interface AssertSpec {
  kind: AssertKind
  /** 实际值的来源：vars 名或 params 名 */
  actual: { source: 'state' | 'param'; name: string }
  /** equals 时的期望值来源 */
  expected?: { source: 'state' | 'param'; name: string }
  min?: number
  max?: number
  label: string
}

export function toSceneAssertion(spec: AssertSpec): SceneAssertion | null {
  if (!spec.actual?.name) return null
  if (spec.kind === 'equals') {
    if (!spec.expected?.name) return null
    return {
      kind: 'equals',
      actual: { kind: spec.actual.source, name: spec.actual.name },
      expected: { kind: spec.expected.source, name: spec.expected.name },
      label: spec.label,
    }
  }
  if (spec.kind === 'integer') {
    return { kind: 'integer', actual: { kind: spec.actual.source, name: spec.actual.name }, label: spec.label }
  }
  if (typeof spec.min !== 'number' || typeof spec.max !== 'number') return null
  return {
    kind: 'inRange',
    actual: { kind: spec.actual.source, name: spec.actual.name },
    min: spec.min,
    max: spec.max,
    label: spec.label,
  }
}
