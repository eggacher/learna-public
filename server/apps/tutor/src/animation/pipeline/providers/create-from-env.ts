/**
 * 环境开关 → 端口装配（沿 S8 createPipelineFromEnv 的样子）：
 * TUTOR_ANIMATION_PROVIDER=llm 走真实模型（Planner/Executor/裁判各一档），
 * 缺省 fake 受控替身：门禁/单测不联网、不花钱、确定性可断言。
 */
import { createFakePlanner } from './fake-planner'
import { createFakeExecutor } from './fake-executor'
import { createFakeJudge } from './fake-judge'
import { createLlmPlanner } from './llm-planner'
import { createLlmExecutor } from './llm-executor'
import { createLlmJudge } from './llm-judge'
import type { PlannerPort } from '../planner.port'
import type { ExecutorPort } from '../executor.port'
import type { JudgePort } from '../judge.port'

export interface AnimationProviderBundle {
  planner: PlannerPort
  executor: ExecutorPort
  judge: JudgePort
}

export function createAnimationProvidersFromEnv(): AnimationProviderBundle {
  if (process.env.TUTOR_ANIMATION_PROVIDER === 'llm') {
    return { planner: createLlmPlanner(), executor: createLlmExecutor(), judge: createLlmJudge() }
  }
  return { planner: createFakePlanner(), executor: createFakeExecutor(), judge: createFakeJudge() }
}
