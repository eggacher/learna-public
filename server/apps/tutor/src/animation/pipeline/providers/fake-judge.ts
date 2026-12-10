/**
 * 裁判受控替身（缺省）：恒通过（意见为空）。
 * 测「裁判打回 → 回炉」分支时用 options 注入失败意见，不猜模型。
 */
import type { JudgeInput, JudgePort, JudgeVerdict } from '../judge.port'

const MODEL_VERSION = 'fake-judge-v1'

export interface FakeJudgeOptions {
  /** 恒打回并给这些意见：测回炉一轮与超预算落兜底的分支 */
  comments?: string[]
}

export function createFakeJudge(options: FakeJudgeOptions = {}): JudgePort {
  return {
    async judge(_input: JudgeInput): Promise<JudgeVerdict> {
      return { pass: (options.comments?.length ?? 0) === 0, comments: options.comments ?? [], modelVersion: MODEL_VERSION }
    },
  }
}
