/**
 * SM-2 适配调度（DDD §6.2 的技术设计落地）：纯函数，无 IO，便于逐分支测试。
 *
 * 与教科书 SM-2 的差异（PRD 9.4「适配不是照搬」）：
 * - 首次复习日不由这里决定：收录次日（D+1）由建调度时写入，这里只算「下一次间隔」；
 * - 答错不降 EF 到失效：EF 减 0.2、下限 1.3，间隔回 1 天，避免一道错题永久高频；
 * - 间隔上限 60 天，防止长间隔把复习挤出学期。
 */

export interface Sm2State {
  /** 连续答对次数；答错归零 */
  repetition: number
  /** 难度因子，区间 [MIN_EASE, MAX_EASE] */
  easeFactor: number
  /** 当前间隔天数（下一次复习距本次的天数） */
  intervalDays: number
}

/** 初始进度：EF 2.5、间隔 1 天（对应 D+1 的首次复习）。 */
export const INITIAL_SM2: Sm2State = { repetition: 0, easeFactor: 2.5, intervalDays: 1 }

export const MIN_EASE = 1.3
export const MAX_EASE = 2.8
export const MAX_INTERVAL_DAYS = 60
/** 答对时的起步间隔：第 1 次答对后 3 天、第 2 次 7 天，之后按 旧间隔 × EF 延长。 */
const CORRECT_LADDER = [3, 7]

export type Sm2Outcome = 'CORRECT' | 'WRONG'

/**
 * 按有效作答推进进度。调用方必须保证只在「有效作答」时调用：
 * UNDETERMINED、用过提示的作答、无效生成题都由上层挡掉（AC-028、AC-062）。
 */
export function applyOutcome(state: Sm2State, outcome: Sm2Outcome): Sm2State {
  if (outcome === 'WRONG') {
    return {
      repetition: 0,
      easeFactor: clampEase(state.easeFactor - 0.2),
      intervalDays: 1,
    }
  }

  const repetition = state.repetition + 1
  const easeFactor = clampEase(state.easeFactor + 0.1)
  // 前两次答对走固定阶梯（3、7 天），之后才按 EF 放大，避免起步就被 EF 拉飞。
  const ladder = CORRECT_LADDER[repetition - 1]
  const intervalDays =
    ladder !== undefined ? ladder : Math.min(MAX_INTERVAL_DAYS, Math.round(state.intervalDays * easeFactor))

  return { repetition, easeFactor, intervalDays }
}

function clampEase(value: number): number {
  return Math.min(MAX_EASE, Math.max(MIN_EASE, Number(value.toFixed(2))))
}

/** 上海日历日加天数：用 UTC 零点容器，避免依赖服务器本地时区（D7）。 */
export function addDays(date: string, days: number): string {
  const base = new Date(`${date}T00:00:00Z`)
  base.setUTCDate(base.getUTCDate() + days)
  return base.toISOString().slice(0, 10)
}

/** 下次复习日 = 本次作答日 + 新间隔；答错固定次日（intervalDays=1 时同日）。 */
export function nextReviewDate(fromDate: string, intervalDays: number): string {
  return addDays(fromDate, intervalDays)
}

/** 收录日 → 首次复习日（已拍板 D+1）。 */
export function firstReviewDateOf(collectedDate: string): string {
  return addDays(collectedDate, 1)
}
