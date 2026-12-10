/**
 * Clock 端口 + Asia/Shanghai 日历日语义（技术决策 D7）。
 * 业务时区固定 Asia/Shanghai；存储一律 UTC；"一天"指上海日历日。
 */
export interface Clock {
  now(): Date
}

export class SystemClock implements Clock {
  now(): Date {
    return new Date()
  }
}

/** 上海日历日 YYYY-MM-DD（planDate、checkIn、weekRange 的统一口径） */
export function todayShanghai(at: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at)
}
