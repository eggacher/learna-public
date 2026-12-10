/**
 * 上海日历日的划窗与校验（S33 抽出，供回执与人工修正共用）。
 *
 * 数据库里的 planDate / date 列是 UTC 零点，业务日期却按上海零点划分：
 * 同一天的开始是「上海 00:00」对应的 UTC 时刻，不是 UTC 零点。
 */
import { ProblemError } from '@server/http'

export const DAY_MS = 86400000
const SHANGHAI_OFFSET_MS = 8 * 3600000

export interface ShanghaiDayWindow {
  /** 日历日本身（UTC 零点），用于按日期列匹配 */
  calendar: Date
  /** 这一天的开始时刻（UTC） */
  start: Date
  /** 这一天的结束时刻（UTC，开区间） */
  end: Date
}

export function shanghaiDayWindow(date: string): ShanghaiDayWindow {
  const calendar = new Date(`${date}T00:00:00Z`)
  const valid =
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    !Number.isNaN(calendar.getTime()) &&
    calendar.toISOString().slice(0, 10) === date
  if (!valid) {
    throw new ProblemError(400, 'TASK_DATE_INVALID', '日期必须是有效的 YYYY-MM-DD')
  }
  const start = new Date(calendar.getTime() - SHANGHAI_OFFSET_MS)
  return { calendar, start, end: new Date(start.getTime() + DAY_MS) }
}

/** 时刻所属的上海日历日（YYYY-MM-DD）。 */
export function shanghaiDateOf(instant: Date): string {
  return new Date(instant.getTime() + SHANGHAI_OFFSET_MS).toISOString().slice(0, 10)
}
