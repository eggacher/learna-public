/**
 * 设备标识与专注序号：一台设备一个稳定随机串，用于任务占用互斥（PRD 7.3）。
 * 与令牌同样存 SecureStore / localStorage；卸载重装会换新标识，旧占用靠心跳超时自然失效。
 *
 * 专注序号也要落盘：App 被杀后本地计数若非持久化会从 0 重来，
 * 与上次会话已用的序号撞车，服务端会把它当成重试而丢弃新的暂停/继续。
 * 用计数器而不是时间戳，是因为服务端 seq 列是 INT4，毫秒时间戳会越界。
 */
import { Platform } from "react-native";

const DEVICE_KEY = "learna.deviceId";
const SEQ_KEY = "learna.focusSeq";
const TICK_MUTED_KEY = "learna.tickMuted";
const AUTO_READ_KEY = "learna.autoRead";

let cachedDeviceId: string | null = null;
let cachedSeq: number | null = null;

const isWeb = Platform.OS === "web";

async function readStored(key: string): Promise<string | null> {
  if (isWeb) {
    return localStorage.getItem(key);
  }
  const SecureStore = await import("expo-secure-store");
  return SecureStore.getItemAsync(key);
}

async function writeStored(key: string, value: string): Promise<void> {
  if (isWeb) {
    localStorage.setItem(key, value);
    return;
  }
  const SecureStore = await import("expo-secure-store");
  await SecureStore.setItemAsync(key, value);
}

/** 专注秒针音效的静音开关：落盘，下次进页面不用再点一遍。 */
export async function loadTickMuted(): Promise<boolean> {
  return (await readStored(TICK_MUTED_KEY)) === "1";
}

export async function saveTickMuted(muted: boolean): Promise<void> {
  await writeStored(TICK_MUTED_KEY, muted ? "1" : "0");
}

/** 小书童回复自动朗读的全局开关：落盘，所有对话页共用同一状态。 */
export async function loadAutoRead(): Promise<boolean> {
  return (await readStored(AUTO_READ_KEY)) === "1";
}

export async function saveAutoRead(enabled: boolean): Promise<void> {
  await writeStored(AUTO_READ_KEY, enabled ? "1" : "0");
}

function createDeviceId(): string {
  const random = Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 10);
  return `dev-${random}`;
}

export async function currentDeviceId(): Promise<string> {
  if (cachedDeviceId) {
    return cachedDeviceId;
  }
  const stored = await readStored(DEVICE_KEY);
  cachedDeviceId = stored ?? createDeviceId();
  await writeStored(DEVICE_KEY, cachedDeviceId);
  return cachedDeviceId;
}

/** 开始专注前调用一次，把持久序号读进内存，之后按同步自增使用。 */
export async function loadFocusSeq(): Promise<void> {
  if (cachedSeq !== null) {
    return;
  }
  const stored = await readStored(SEQ_KEY);
  const parsed = Number(stored);
  // 服务端会话的 STARTED 固定占用序号 1，首次客户端动作从 2 开始。
  cachedSeq = Number.isInteger(parsed) && parsed > 1 ? parsed : 1;
}

/** 会话内单调递增；跨重启也继续往前走。 */
export function nextFocusSeq(): number {
  cachedSeq = (cachedSeq ?? 0) + 1;
  void writeStored(SEQ_KEY, String(cachedSeq));
  return cachedSeq;
}
