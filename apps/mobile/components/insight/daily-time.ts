/**
 * 学情回执的时间换算（S33）：回执里的时刻是 ISO，页面一律按上海时间展示与编辑。
 *
 * 为什么单独抽一层：时间线要分钟数、行要 HH:MM、修正要「HH:MM → ISO」，
 * 三处都用上海偏移，散落在组件里迟早有一处漏算时区。
 */

const SHANGHAI_OFFSET_MS = 8 * 3600000
const MINUTES_PER_DAY = 24 * 60

/** ISO → 上海时间 HH:MM。 */
export function shanghaiClock(iso: string): string {
  const minutes = shanghaiMinuteOf(iso)
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`
}

/** ISO → 当天上海时间的第几分钟（0–1439）。 */
export function shanghaiMinuteOf(iso: string): number {
  const shifted = new Date(new Date(iso).getTime() + SHANGHAI_OFFSET_MS)
  return shifted.getUTCHours() * 60 + shifted.getUTCMinutes()
}

/** 「HH:MM」→ 分钟；格式不对或越界返回 null，由调用方报错，不静默兜底。 */
export function minuteFromClock(text: string): number | null {
  const matched = /^(\d{1,2}):(\d{2})$/.exec(text.trim())
  if (!matched) {
    return null
  }
  const hour = Number(matched[1])
  const minute = Number(matched[2])
  if (hour > 23 || minute > 59) {
    return null
  }
  return hour * 60 + minute
}

/** 上海日历日的第几分钟 → ISO 时刻。 */
export function isoFromMinute(date: string, minute: number): string {
  const base = new Date(`${date}T00:00:00Z`).getTime() - SHANGHAI_OFFSET_MS
  return new Date(base + minute * 60000).toISOString()
}

/** 上海日历日的第 0 分钟（用于判断「晚于现在」）。 */
export function shanghaiStartOfDay(date: string): number {
  return new Date(`${date}T00:00:00Z`).getTime() - SHANGHAI_OFFSET_MS
}

/** 现在这一刻在所选日期的第几分钟；不是今天时返回整日，调用方按需取用。 */
export function shanghaiMinuteNow(): number {
  return shanghaiMinuteOf(new Date().toISOString())
}

export { MINUTES_PER_DAY }
