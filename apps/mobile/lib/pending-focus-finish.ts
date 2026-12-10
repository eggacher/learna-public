/** 保存尚未确认的本轮结束请求，重启后先补报，避免等待时间计入专注。 */
import { Platform } from "react-native";
import type { PendingPause } from "./pause-queue";

export interface PendingFocusFinish {
  sessionId: string;
  seq: number;
  occurredAt: string;
  pauses: PendingPause[];
}

function keyOf(childId: string, taskId: string): string {
  return `learna.focusFinish.${childId}.${taskId}`;
}

export async function readPendingFocusFinish(childId: string, taskId: string): Promise<PendingFocusFinish | null> {
  const key = keyOf(childId, taskId);
  const value = Platform.OS === "web" ? localStorage.getItem(key) : await (await import("expo-secure-store")).getItemAsync(key);
  if (!value) {
    return null;
  }
  return JSON.parse(value) as PendingFocusFinish;
}

export async function savePendingFocusFinish(childId: string, taskId: string, pending: PendingFocusFinish): Promise<void> {
  const key = keyOf(childId, taskId);
  const value = JSON.stringify(pending);
  if (Platform.OS === "web") {
    localStorage.setItem(key, value);
    return;
  }
  await (await import("expo-secure-store")).setItemAsync(key, value);
}

export async function clearPendingFocusFinish(childId: string, taskId: string): Promise<void> {
  const key = keyOf(childId, taskId);
  if (Platform.OS === "web") {
    localStorage.removeItem(key);
    return;
  }
  await (await import("expo-secure-store")).deleteItemAsync(key);
}
