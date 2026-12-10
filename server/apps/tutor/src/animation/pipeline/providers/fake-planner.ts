/**
 * Planner 受控替身（缺省）：不联网、确定性输出，让生成流水线的机械分支可测。
 *
 * 模板题（正则命中 + 参数抽取）直接给快道答案；其余题给一份「两幕万能大纲」——
 * 它不装成真实规划水平（真实规划在 llm-planner），但产出的形状与纪律完全一致。
 * 测试要打否决/回炉分支时用 options 注入行为，不猜模型。
 */
import { detectTemplate } from '../../template-registry'
import type { PlannerInput, PlannerPlan, PlannerPort } from '../planner.port'

const MODEL_VERSION = 'fake-planner-v1'

export interface FakePlannerOptions {
  /** 恒否决：测「出兜底梯、无卡」分支 */
  alwaysReject?: boolean
  /** 大纲幕数（默认 2，测预算上限用） */
  stageCount?: number
}

export function createFakePlanner(options: FakePlannerOptions = {}): PlannerPort {
  return {
    async plan(input: PlannerInput): Promise<PlannerPlan | null> {
      if (options.alwaysReject || input.conversation) {
        return {
          templateModel: null,
          templateParams: {},
          rejected: true,
          rejectReason: input.conversation ? 'fake 不支持多轮题面解析' : '这道题是概念解释，动画帮不上忙（fake 恒否决）',
          stageOutlines: [],
          canvasNotes: null,
          modelVersion: MODEL_VERSION,
        }
      }
      // 快道：正则命中 + 参数抽得动，直接给模板答案（与编排层的正则快道同源，双保险）
      const entry = detectTemplate(input.problemText)
      if (entry) {
        const params = entry.tryExtractParams(input.problemText) ?? {}
        return {
          templateModel: entry.model,
          templateParams: params,
          rejected: false,
          rejectReason: null,
          stageOutlines: [],
          canvasNotes: null,
          modelVersion: MODEL_VERSION,
        }
      }
      const stageCount = options.stageCount ?? 2
      return {
        templateModel: null,
        templateParams: {},
        rejected: false,
        rejectReason: null,
        stageOutlines: Array.from({ length: stageCount }, (_, index) => ({
          id: `s${index}-fake`,
          narration: index === 0 ? '先看清题目给了什么，把它们摆出来。' : '再一步步算，答案就出来了。',
          intent: index === 0 ? '展示题目条件' : '展示求解过程',
          assertSpecs: index === stageCount - 1 ? ['最终答案是一个自然数'] : [],
        })),
        canvasNotes: '画布 400×300，对象从左往右排',
        modelVersion: MODEL_VERSION,
      }
    },
  }
}
