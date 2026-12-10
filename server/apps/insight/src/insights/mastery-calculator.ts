/**
 * 掌握度分档纯函数（PRD 6.2、AC-051、AC-060）：输入某孩子某知识点的有效样本，输出分档与近期正确率。
 *
 * 三个刻意的选择：
 * 1. 只看**最近 5 次**：学情说的是「近期表现」，不是历史累计成绩；
 * 2. 少于 3 次一律「数据不足」：两次对错说明不了什么，宁可如实说没有依据；
 * 3. 分档用**未四舍五入**的正确率比阈值：0.796 不能因为「显示成 80%」就变成表现稳定。
 */
import type { InsightLevel } from '@learna/contracts'

/** 展示窗口大小：超过它的更早记录仍入库，但不参与分档 */
export const MASTERY_WINDOW_SIZE = 5
/** 出的下界：少于这个样本数只显示「数据不足」 */
export const MASTERY_MIN_SAMPLES = 3
/** 需要加强的上界（不含） */
const NEEDS_IMPROVEMENT_BELOW = 0.6
/** 表现稳定的下界（含） */
const STABLE_FROM = 0.8

export interface MasterySampleInput {
  correct: boolean
  attemptedAt: Date
}

export interface MasteryVerdict {
  level: InsightLevel
  /** 数据不足时为 null：让前端「没有百分比可显示」，而不是显示 0% */
  recentAccuracy: number | null
  /** 进入分档的样本数（窗口内实际条数，最多 5 条） */
  sampleCount: number
}

/**
 * 正确率 → 分档。用的是原始比值，不接受调用方先做百分比四舍五入：
 * 「显示 80%」和「真的是 80%」是两回事。
 */
export function classifyAccuracy(accuracy: number): InsightLevel {
  if (accuracy < NEEDS_IMPROVEMENT_BELOW) return 'NEEDS_IMPROVEMENT'
  if (accuracy < STABLE_FROM) return 'CONSOLIDATING'
  return 'STABLE'
}

/**
 * 取最近窗口：按作答时间从新到旧。时间相同时按正确与否排不稳定，
 * 因此调用方传进来的样本应先按确定顺序取出（DB 用 attemptedAt, id 二级排序）。
 */
export function recentWindow(
  samples: readonly MasterySampleInput[],
  size: number = MASTERY_WINDOW_SIZE,
): MasterySampleInput[] {
  return [...samples]
    .sort((left, right) => right.attemptedAt.getTime() - left.attemptedAt.getTime())
    .slice(0, size)
}

export function calculateMastery(samples: readonly MasterySampleInput[]): MasteryVerdict {
  const window = recentWindow(samples)
  if (window.length < MASTERY_MIN_SAMPLES) {
    return { level: 'INSUFFICIENT_DATA', recentAccuracy: null, sampleCount: window.length }
  }
  const correctCount = window.filter((sample) => sample.correct).length
  const accuracy = correctCount / window.length
  return { level: classifyAccuracy(accuracy), recentAccuracy: accuracy, sampleCount: window.length }
}
