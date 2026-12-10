/**
 * 提醒排期的纯计算：不碰 expo-notifications，便于单独推演与复用。
 * 时间一律按业务时区 Asia/Shanghai 计算——孩子在上海晚上 19:30 写作业，
 * 不能因为设备时区不同而错位（技术决策 D7）。上海无夏令时，可以直接按 +08:00 折算。
 */

/** 未来第 offset 天的上海日期（YYYY-MM-DD）。 */
export function shanghaiDate(offsetDays = 0): string {
  const shifted = new Date(Date.now() + offsetDays * 24 * 60 * 60 * 1000);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(shifted);
}

/** 把「上海日期 + HH:mm」折成一个绝对时刻。 */
export function shanghaiInstant(date: string, time: string): Date {
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  return new Date(Date.UTC(year, month - 1, day, hour - 8, minute));
}

export interface ReminderTask {
  id: string;
  title: string;
  daily: boolean;
  done?: string;
  reminderTime?: string | null;
  minutes?: number;
}

export interface ReminderSlot {
  identifier: string;
  fireAt: Date;
  title: string;
  body: string;
}

/** 长期任务滚动排 7 天：手机不在线也能按时提醒，打开 App 再往后续。 */
export const DAILY_HORIZON_DAYS = 7;

/**
 * 一个任务该排哪些提醒。
 * 普通任务完成即不再提醒；长期任务今天完成只取消今天，往后 6 天照排（明天还得写）。
 */
export function planReminderSlots(task: ReminderTask, now = new Date()): ReminderSlot[] {
  if (!task.reminderTime || (task.done && !task.daily)) {
    return [];
  }
  const days = task.daily ? DAILY_HORIZON_DAYS : 1;
  const firstOffset = task.done ? 1 : 0;
  const body = `${task.title}${task.minutes ? ` · 约 ${task.minutes} 分钟` : ""}`;
  const slots: ReminderSlot[] = [];
  for (let offset = firstOffset; offset < days; offset += 1) {
    const date = shanghaiDate(offset);
    const fireAt = shanghaiInstant(date, task.reminderTime);
    // 今天的提醒时刻已过就不补：错过的提醒弹出来只会让孩子困惑。
    if (fireAt.getTime() <= now.getTime()) {
      continue;
    }
    slots.push({ identifier: `reminder:${task.id}:${date}`, fireAt, title: "到点啦，做一件就好", body });
  }
  return slots;
}
