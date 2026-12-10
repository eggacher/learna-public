/**
 * Executor 受控替身（缺省）：每幕产出「必然过验证」的最小命令集。
 *
 * 它不做真讲解——自动道的真实质量在 llm-executor；替身的存在意义是让
 * 流水线的机械环节（预算记账、回炉、组装、缓存）不依赖模型就能测。
 * 产出纪律与真执行器一致：断言引用自己 setVar 写下的状态，值是幕数
 * （确定性可复算），模拟器逐幕跑断言必过。
 */
import type { ExecutorInput, ExecutedStage, ExecutorPort } from '../executor.port'

const MODEL_VERSION = 'fake-executor-v1'

export function createFakeExecutor(): ExecutorPort {
  return {
    async executeStage(input: ExecutorInput): Promise<ExecutedStage> {
      const varName = `${input.stage.id}_value`
      return {
        stage: {
          id: input.stage.id,
          narration: input.stage.narration,
          commands: [{ op: 'setVar', name: varName, value: input.knownFigureIds.length + 1 }],
          asserts: [
            {
              kind: 'integer',
              actual: { kind: 'state', name: varName },
              label: `${input.stage.id} 的中间量是整数`,
            },
          ],
        },
        llmCalls: 1,
        assertWarnings: [],
      }
    },
  }
}
