/**
 * 周粒度日历工具（D7：业务时区固定 Asia/Shanghai）。
 *
 * 只在「日历日」上做加减，不碰时刻：周报窗口是「上周一 00:00 – 上周日 24:00」，
 * 用 UTC 零点的 Date 容器表示日历日，与 Prisma 的 @db.Date 对齐。
 * 上海自 1991 年起无夏令时，这里不做 DST 修正。
 */
import { todayShanghai } from '@server/clock'

const DAY_MS = 24 * 60 * 60 * 1000

/** 日历日字符串 → UTC 零点容器 */
export function dateOfDay(day: string): Date {
  return new Date(`${day}T00:00:00Z`)
}

/** UTC 零点容器 → 日历日字符串（YYYY-MM-DD） */
export function dayOf(date: Date): string {
  return date.toISOString().slice(0, 10)
}

/** 日历日加减天数 */
export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * DAY_MS)
}

/** 该日历日所在周的周一（周一为一周之始） */
export function mondayOf(date: Date): Date {
  const weekday = date.getUTCDay() // 0=周日
  const offset = weekday === 0 ? 6 : weekday - 1
  return addDays(date, -offset)
}

/**
 * 上一周的周一（以「现在」为基准，按上海日历日算）。
 * 周一 06:00 生成时算出来的就是「昨天结束的那一周」的周一。
 */
export function previousWeekStart(now: Date = new Date()): string {
  const today = mondayOf(dateOfDay(todayShanghai(now)))
  return dayOf(addDays(today, -7))
}

/** 一个自然周的起止（周日为最后一天，含当天），供 DTO 直接展示 */
export function weekRangeOf(weekStart: string): { weekStart: string; weekEnd: string } {
  const start = dateOfDay(weekStart)
  return { weekStart, weekEnd: dayOf(addDays(start, 6)) }
}

/** 该周的时间窗（左闭右开），用于按时间落窗的查询 */
export function weekWindowOf(weekStart: string): { start: Date; end: Date } {
  const start = dateOfDay(weekStart)
  return { start, end: addDays(start, 7) }
}
