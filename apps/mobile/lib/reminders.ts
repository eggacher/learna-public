/**
 * 任务提醒：提醒时刻建任务时就已知，所以用本地通知，不依赖服务端推送
 * （服务端推送留给后续切片的复习/周报）。
 *
 * 对账策略：每次今日列表刷新就「全量重排」——先清掉本设备排过的提醒，再按当前列表排一遍。
 * 本地通知没有服务端真相，靠增量维护必然越用越乱，全量对账是最省心的幂等做法。
 * web 端没有通知能力（e2e 也跑在 web），这里整体空转。
 */
import { Platform } from "react-native";
import { planReminderSlots, type ReminderSlot, type ReminderTask } from "./reminder-schedule";

type NotificationsModule = typeof import("expo-notifications");

let notifications: NotificationsModule | null = null;
let handlerReady = false;

async function loadNotifications(): Promise<NotificationsModule | null> {
  if (Platform.OS === "web") {
    return null;
  }
  if (!notifications) {
    const raw = (await import("expo-notifications")) as unknown as Record<string, unknown>;
    const resolved = (typeof raw.setNotificationHandler === "function" ? raw : raw.default) as NotificationsModule | undefined;
    notifications = resolved && typeof resolved.setNotificationHandler === "function" ? resolved : null;
  }
  if (!notifications) {
    return null;
  }
  if (!handlerReady) {
    handlerReady = true;
    notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: false,
        shouldSetBadge: false,
      }),
    });
  }
  return notifications;
}

async function ensurePermission(module: NotificationsModule): Promise<boolean> {
  const current = await module.getPermissionsAsync();
  if (current.granted) {
    return true;
  }
  if (!current.canAskAgain) {
    return false;
  }
  const asked = await module.requestPermissionsAsync();
  return asked.granted;
}

async function schedule(module: NotificationsModule, slots: ReminderSlot[]): Promise<void> {
  for (const slot of slots) {
    await module.scheduleNotificationAsync({
      identifier: slot.identifier,
      content: { title: slot.title, body: slot.body },
      trigger: { type: module.SchedulableTriggerInputTypes.DATE, date: slot.fireAt },
    });
  }
}

async function clearScheduled(module: NotificationsModule, keep: (identifier: string) => boolean): Promise<void> {
  const scheduled = await module.getAllScheduledNotificationsAsync();
  for (const item of scheduled) {
    if (item.identifier.startsWith("reminder:") && !keep(item.identifier)) {
      await module.cancelScheduledNotificationAsync(item.identifier);
    }
  }
}

/** 按当前任务列表全量对账；任务列表为空也会清空旧提醒（例如换了孩子档案）。 */
export async function syncTaskReminders(tasks: ReminderTask[]): Promise<void> {
  const module = await loadNotifications();
  if (!module) {
    return;
  }
  const slots = tasks.flatMap((task) => planReminderSlots(task));
  if (slots.length > 0 && !(await ensurePermission(module))) {
    return;
  }
  const wanted = new Set(slots.map((slot) => slot.identifier));
  await clearScheduled(module, (identifier) => wanted.has(identifier));
  await schedule(module, slots);
}

/** 任务完成或移除时立刻撤掉它的提醒，不等下一次列表刷新。 */
export async function cancelTaskReminders(taskId: string): Promise<void> {
  const module = await loadNotifications();
  if (!module) {
    return;
  }
  const prefix = `reminder:${taskId}:`;
  await clearScheduled(module, (identifier) => !identifier.startsWith(prefix));
}
