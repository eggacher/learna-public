/**
 * 动画制作的步骤表（S34 拍板 #3）：把「每一步做到哪了」记成一张表，每次变化都整表报给调用方落库。
 *
 * 表里只有步骤码、状态和个数——结构上放不下答案数值，孩子不会在动画出来前看到答案。
 * 步骤按发生顺序追加，最后一项就是当前这一步；没通过时最后一项是 FAILED，前端据此指出是哪一步。
 */
import type { TutorAnimationStep, TutorAnimationStepKey, TutorAnimationStepStatus } from '@learna/contracts'
import type { ReportAnimationProgress } from './progress'

export interface StepTracker {
  /** 记一步的状态：新步骤按发生顺序追加，同一步再次上报就覆盖（重写后幕数会变）。 */
  setStep(key: TutorAnimationStepKey, status: TutorAnimationStepStatus, count?: number): Promise<void>
  /** 出异常时把正在做的那一步改判没通过：否则孩子看到的最后一行会永远停在进行中。 */
  failRunningStep(): Promise<void>
  /** 从某一步重来（整页重写）：这一步改回进行中，它后面的步骤作废移除——它们说的是被丢掉的那一版页面。 */
  restartFrom(key: TutorAnimationStepKey): Promise<void>
}

export function createStepTracker(report: ReportAnimationProgress): StepTracker {
  const steps: TutorAnimationStep[] = []
  const publish = async (): Promise<void> => {
    // 报出去的是副本：调用方落库、透传时改不动这张表。
    await report({ steps: steps.map((entry) => ({ ...entry })) })
  }
  const setStep = async (key: TutorAnimationStepKey, status: TutorAnimationStepStatus, count?: number): Promise<void> => {
    const index = steps.findIndex((entry) => entry.key === key)
    // 状态没变就不重复上报：收尾时把几步再标一遍完成，不该多出几次落库。
    if (index >= 0 && steps[index].status === status && steps[index].count === count) {
      return
    }
    const next: TutorAnimationStep = count === undefined ? { key, status } : { key, status, count }
    if (index >= 0) {
      steps[index] = next
    } else {
      steps.push(next)
    }
    await publish()
  }
  return {
    setStep,
    failRunningStep: async () => {
      const running = steps.find((entry) => entry.status === 'RUNNING')
      if (!running) {
        return
      }
      await setStep(running.key, 'FAILED')
    },
    restartFrom: async (key) => {
      const index = steps.findIndex((entry) => entry.key === key)
      // 已经停在这一步进行中、后面没有别的步骤：表本来就是重来的样子，不用再报一次。
      if (index < 0 || (steps.length === index + 1 && steps[index].status === 'RUNNING')) {
        return
      }
      steps.splice(index)
      steps.push({ key, status: 'RUNNING' })
      await publish()
    },
  }
}
