/**
 * 预算器与验证收口（S18 拍板 #8）：LLM 调用次数硬上限 + 代码验证单点。
 *
 * 预算是全局的：Planner 1 次 + 每幕 ReAct 循环 + 裁判 1 次全记在一本账上，
 * 超限立即止损落兜底梯——解法永不为动画等待（拍板 #13）。
 * 代码验证是数学正确性的唯一关卡：形状 → 模拟器逐幕断言，两道都过才算过。
 */
import type { SceneScript } from '@learna/contracts'
import { simulateScene, validateScriptShape } from '../scene-simulator'

/** 全脚本生成的 LLM 调用上限（拍板 #8）：一层规划 + ≤6 幕工具循环 + 裁判 + 一轮回炉。 */
export const ANIMATION_LLM_BUDGET = 20

export class LlmBudget {
  private used = 0
  private overran = false

  constructor(private readonly max = ANIMATION_LLM_BUDGET) {}

  /** 记账并判断是否还有余量；超限返回 false 并记下越界事实（止损时的理由用）。 */
  spend(calls: number): boolean {
    if (this.used + calls > this.max) {
      this.overran = true
      return false
    }
    this.used += calls
    return true
  }

  get exhausted(): boolean {
    return this.used >= this.max
  }

  get overrun(): boolean {
    return this.overran
  }

  get spent(): number {
    return this.used
  }
}

/** 代码验证：形状 → 模拟器逐幕断言；返回可读问题清单（空即通过）。 */
export function verifyScript(script: SceneScript): string[] {
  const shapeProblems = validateScriptShape(script)
  if (shapeProblems.length > 0) return shapeProblems.map((problem) => `形状：${problem}`)
  const result = simulateScene(script)
  if (result.ok) return []
  return result.stages
    .filter((stage) => !stage.ok)
    .map((stage) => `幕 ${stage.stageId}：${stage.failures.join('；') || '命令执行失败'}`)
}
