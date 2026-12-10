/**
 * 动画制作进度（S18 拍板 #17）的服务端约定：谁等模型，谁在等之前报一次。
 *
 * 回调只收阶段码和个数——模型的原话、计划的说明文字、算出来的结果一律不进这里。
 * 孩子看到的是「系统正在做什么」，不是一份可能被推翻的计划，也不会在动画出来前看到答案。
 */
import type { TutorAnimationProgress } from '@learna/contracts'
import { logger } from '@server/log'

/** 编排器交给通用道的回调；落库由最外层的调用方做，管线里只管报。 */
export type ReportAnimationProgress = (progress: TutorAnimationProgress) => Promise<void>

/** 不需要进度的调用方（单测、只调工具的地方）传这个，工具内部就不用到处判空。 */
export function ignoreProgress(): Promise<void> {
  return Promise.resolve()
}

/**
 * 把调用方的回调包一层再交给各条道：相邻两次报的一样不重复通知（读题阶段规划器和通用道各报一次，
 * 对孩子来说是同一件事）；回调出错只记日志——报进度是附带的，不能反过来把生成拖垮。
 */
export function createProgressReporter(target?: ReportAnimationProgress): ReportAnimationProgress {
  let lastReported = ''
  return async (progress) => {
    const key = JSON.stringify(progress)
    if (!target || key === lastReported) {
      return
    }
    lastReported = key
    try {
      await target(progress)
    } catch (error) {
      logger.warn('[tutor] animation progress report failed', error)
    }
  }
}
