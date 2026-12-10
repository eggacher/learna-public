/**
 * 推送时刻（拍板 #2、#3，D7 时区纪律）：
 * - 复习提醒：**计划当日 16:30**（放学后，避开凌晨 05:00 排计划）；
 * - 周报提醒：周报是周一 06:00 生成的，推在**周一 08:00**（家长通勤前）。
 *
 * 都用「上海日历日 + 带 +08:00 偏移的字符串」构造时刻：
 * Asia/Shanghai 无夏令时、恒为 UTC+8，固定偏移不会像本地时区那样随机器设置漂移，
 * 也比换算成 UTC 再手算小时更好读。
 */

const SHANGHAI_OFFSET = '+08:00'

/** 计划日 16:30。planDate 为上海日历日（YYYY-MM-DD）。 */
export function reviewScheduleAt(planDate: string): Date {
  return atShanghai(planDate, '16:30:00')
}

/** 周报的那一周结束日（周日）→ 次日周一 08:00。 */
export function weeklyScheduleAt(weekEnd: string): Date {
  return atShanghai(addDays(weekEnd, 1), '08:00:00')
}

function atShanghai(date: string, time: string): Date {
  const parsed = new Date(`${date}T${time}${SHANGHAI_OFFSET}`)
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`无法解析日期：${date}`)
  }
  return parsed
}

/** 只做日历日加减，不经本地时区：用 UTC 正午锚定，避开夏令时空档。 */
export function addDays(date: string, days: number): string {
  const anchored = new Date(`${date}T12:00:00Z`)
  anchored.setUTCDate(anchored.getUTCDate() + days)
  return anchored.toISOString().slice(0, 10)
}
