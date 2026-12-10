/**
 * 推送文案：固定模板，不做 LLM 个性化（S9 卡「明确不做」）。
 *
 * 隐私纪律的落点就在这里——横幅是锁屏可见的：
 * - 不放科目、知识点、正确率、错题内容；
 * - 不放情绪信息（`hasSevereEmotionAlert` 绝不进横幅），也绝不进 extras；
 * - 不放孩子原话；
 * - 多孩只靠昵称区分。
 * 学情内容与情绪提示一律留在 App 页面里，点开才看。
 */
import type { NotifyKind } from '@learna/contracts'

/**
 * 复习提醒：只说「有几道题等着」，不说哪科哪题。
 * 数量来自 S6 的 plannedCount（受上限约束后真正排进计划的题数）。
 */
export function reviewReminderText(plannedCount: number): string {
  return `今天有 ${plannedCount} 道复习题等着你`
}

/** 周报提醒：只说「已生成」，点进去才看内容。 */
export function weeklyReportText(childName: string): string {
  return `${childName}的上周学习周报已生成`
}

export function alertFor(kind: NotifyKind, input: { plannedCount?: number; childName: string }): string {
  if (kind === 'REVIEW_REMINDER') return reviewReminderText(input.plannedCount ?? 0)
  return weeklyReportText(input.childName)
}
