/**
 * 动画制作进度（S18 拍板 #17，S34 改为步骤表）的服务端约定：谁在做某一步，谁在做的期间报。
 *
 * 回调只收步骤码、状态和个数——模型的原话、计划的说明文字、算出来的结果一律不进这里。
 * 孩子看到的是「系统正在做什么」，不是一份可能被推翻的计划，也不会在动画出来前看到答案。
 * 步骤表怎么记见 step-tracker.ts。
 */
import type { TutorAnimationProgress } from '@learna/contracts'
import { logger } from '@server/log'

/** 编排器交给自由页道的回调；落库由最外层的调用方做，管线里只管报。 */
export type ReportAnimationProgress = (progress: TutorAnimationProgress) => Promise<void>

/** 不需要进度的调用方（单测、只调工具的地方）传这个，工具内部就不用到处判空。 */
export function ignoreProgress(): Promise<void> {
  return Promise.resolve()
}

/**
 * 把调用方的回调包一层再交给自由页道：相邻两次报的一样不重复通知（同一份步骤表重复报没有意义）；
 * 回调出错只记日志——报进度是附带的，不能反过来把生成拖垮。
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
