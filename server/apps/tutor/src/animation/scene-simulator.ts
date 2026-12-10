/**
 * 场景脚本模拟器（S18）：按脚本把 figures/states/commands 在服务端「空跑」一遍并逐幕验断言。
 *
 * 为什么要有它：Verifier 不能靠开浏览器验脚本——把命令应用逻辑写成纯 TS，
 * 生成链路（B 步 Verifier）与模板单测（A 步）共用同一份执行语义；
 * 引擎内嵌的 JS 断言检查只是播放期的安全网，正确性的裁判在这里。
 */
import type { SceneCommand, SceneFigure, SceneScript } from '@learna/contracts'
import { evaluateAssertion, type ExprResolver, type KernelResult } from './math-kernels'

/** 模拟结束时的画布快照：Verifier 可对最终状态追加检查（如 P* 恰在河上）。 */
export interface SceneSnapshot {
  figures: Map<string, SceneFigure>
  vars: Map<string, number>
  hidden: Set<string>
}

export interface StageSimResult {
  stageId: string
  /** 本幕断言全过 = true；失败时 failures 给出可读解释 */
  ok: boolean
  failures: string[]
}

export interface SceneSimResult {
  ok: boolean
  stages: StageSimResult[]
  snapshot: SceneSnapshot
}

/** 脚本级静态检查：不跑命令就该成立的条件（版本、幕数、交互目标存在）。 */
export function validateScriptShape(script: SceneScript): string[] {
  const problems: string[] = []
  if (script.version !== 1) problems.push(`不支持的脚本版本 ${script.version}`)
  if (script.stages.length === 0) problems.push('脚本没有任何幕')
  if (script.stages.length > 6) problems.push(`幕数 ${script.stages.length} 超过上限 6（拍板 #8）`)
  if (!script.meta.title || !script.meta.problemText) problems.push('meta 缺标题或题面')
  if (script.stages.some((stage) => !stage.narration || stage.narration.length > 80)) {
    problems.push('存在缺讲解词或超 80 字的幕（口语化红线）')
  }
  const figureIds = new Set(script.figures.map((figure) => figure.id))
  for (const command of script.stages.flatMap((stage) => stage.commands)) {
    const target = commandTarget(command)
    if (target && !figureIds.has(target)) problems.push(`命令指向不存在的对象 ${target}`)
  }
  for (const interaction of script.interactions) {
    if (!figureIds.has(interaction.target) && !(interaction.target in script.params)) {
      problems.push(`交互指向不存在的对象/参数 ${interaction.target}`)
    }
  }
  return problems
}

function commandTarget(command: SceneCommand): string | null {
  return command.op === 'setVar' ? null : command.target
}

/** 从空画布起按顺序执行全部命令，逐幕跑断言；任何异常都折算成该幕失败，绝不抛出。 */
export function simulateScene(script: SceneScript): SceneSimResult {
  const figures = new Map<string, SceneFigure>()
  for (const figure of script.figures) figures.set(figure.id, structuredClone(figure))
  const vars = new Map<string, number>()
  const hidden = new Set<string>()
  const stages: StageSimResult[] = []

  for (const stage of script.stages) {
    let failure: string | null = null
    for (const command of stage.commands) {
      if (failure) break
      failure = applyCommand(command, figures, vars, hidden)
    }
    const assertFailures = failure ? [failure] : runAssertions(script, stage.asserts, figures, vars)
    stages.push({ stageId: stage.id, ok: assertFailures.length === 0, failures: assertFailures })
  }

  const last = stages[stages.length - 1]
  return {
    ok: stages.every((stage) => stage.ok),
    stages,
    snapshot: { figures, vars, hidden },
  }
}

function runAssertions(
  script: SceneScript,
  asserts: SceneScript['stages'][number]['asserts'],
  figures: Map<string, SceneFigure>,
  vars: Map<string, number>,
): string[] {
  const resolver: ExprResolver = {
    param: (name) => script.params[name],
    state: (name) => vars.get(name),
  }
  const failures: string[] = []
  for (const assertion of asserts) {
    const problem = evaluateAssertion(assertion, resolver)
    if (problem) failures.push(problem)
  }
  return failures
}

/** 单条命令应用；返回 null 成功，返回字符串为可读失败（Verifier 汇给回炉理由）。 */
function applyCommand(
  command: SceneCommand,
  figures: Map<string, SceneFigure>,
  vars: Map<string, number>,
  hidden: Set<string>,
): string | null {
  try {
    switch (command.op) {
      case 'setVar': {
        vars.set(command.name, command.value)
        return null
      }
      case 'show': {
        hidden.delete(command.target)
        return null
      }
      case 'hide': {
        hidden.add(command.target)
        return null
      }
      case 'movePoint': {
        const figure = figures.get(command.target)
        if (!figure || figure.kind !== 'point') return `movePoint 目标 ${command.target} 不是点对象`
        figure.x = command.x
        figure.y = command.y
        return null
      }
      case 'setProp': {
        const figure = figures.get(command.target)
        if (!figure) return `setProp 目标 ${command.target} 不存在`
        if (!isWritableProp(figure, command.prop)) return `对象 ${command.target} 不可写属性 ${command.prop}`
        ;(figure as unknown as Record<string, unknown>)[command.prop] = command.value
        return null
      }
      default: {
        // 走不到：contracts 的命令联合已穷尽；防未来加 op 忘了同步模拟器
        return `未知命令 ${(command as { op: string }).op}`
      }
    }
  } catch (error) {
    return `命令执行异常：${error instanceof Error ? error.message : String(error)}`
  }
}

/** 可写属性白名单：位置与身份字段不许被命令改写，防止脚本绕过算核直接摆坐标。 */
function isWritableProp(figure: SceneFigure, prop: string): boolean {
  switch (figure.kind) {
    case 'point':
      return prop === 'label'
    case 'segment':
      return prop === 'dashed'
    case 'label':
      return prop === 'text'
    case 'counter':
      return prop === 'value' || prop === 'label'
  }
}

/** 快照取数（Verifier 追加检查用）。 */
export function snapshotPoint(snapshot: SceneSnapshot, id: string): KernelResult<{ x: number; y: number }> {
  const figure = snapshot.figures.get(id)
  if (!figure || figure.kind !== 'point') return { ok: false, reason: `点 ${id} 不存在` }
  return { ok: true, value: { x: figure.x, y: figure.y } }
}

export function snapshotVar(snapshot: SceneSnapshot, name: string): number | undefined {
  return snapshot.vars.get(name)
}
