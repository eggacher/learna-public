/**
 * 令牌安全存储：原生端走 SecureStore（Keychain/Keystore），web 端退回 localStorage
 * （expo-secure-store 在 web 是空实现；web 本就是开发/e2e 场景，可接受）。
 * 内存缓存避免每次请求读存储；写入时内存与持久层保持同步。
 */
import { Platform } from "react-native";

const ACCESS_KEY = "learna.accessToken";
const REFRESH_KEY = "learna.refreshToken";
// 登录用户名只用于「我的」页展示账号，不是凭据，跟令牌一起存取即可
const USERNAME_KEY = "learna.username";

let accessToken: string | null = null;
let refreshToken: string | null = null;
let username: string | null = null;

const isWeb = Platform.OS === "web";

export async function loadTokens(): Promise<void> {
  if (isWeb) {
    accessToken = localStorage.getItem(ACCESS_KEY);
    refreshToken = localStorage.getItem(REFRESH_KEY);
    username = localStorage.getItem(USERNAME_KEY);
    return;
  }
  const SecureStore = await import("expo-secure-store");
  accessToken = await SecureStore.getItemAsync(ACCESS_KEY);
  refreshToken = await SecureStore.getItemAsync(REFRESH_KEY);
  username = await SecureStore.getItemAsync(USERNAME_KEY);
}

export function currentAccessToken(): string | null {
  return accessToken;
}

export function currentRefreshToken(): string | null {
  return refreshToken;
}

/**
 * 从 access 令牌里读用户名：老版本 App 登录时没存过用户名，
 * 令牌载荷里有 `username`，这样升级后不必强制重新登录也能显示账号。
 */
function usernameFromAccessToken(token: string | null): string | null {
  if (!token) return null;
  const payload = token.split(".")[1];
  if (!payload) return null;
  try {
    // base64url → JSON；RN 没有 Buffer，用 atob 再按 UTF-8 解码
    const normalized = payload.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
    const decoded = JSON.parse(atob(padded)) as { username?: unknown };
    return typeof decoded.username === "string" ? decoded.username : null;
  } catch {
    return null;
  }
}

/** 当前登录用户名；本地没存时退回令牌载荷，用于「我的」页展示账号。 */
export function currentUsername(): string | null {
  return username ?? usernameFromAccessToken(accessToken);
}

export async function saveUsername(value: string): Promise<void> {
  username = value;
  if (isWeb) {
    localStorage.setItem(USERNAME_KEY, value);
    return;
  }
  const SecureStore = await import("expo-secure-store");
  await SecureStore.setItemAsync(USERNAME_KEY, value);
}

export async function saveTokens(access: string, refresh: string): Promise<void> {
  accessToken = access;
  refreshToken = refresh;
  if (isWeb) {
    localStorage.setItem(ACCESS_KEY, access);
    localStorage.setItem(REFRESH_KEY, refresh);
    return;
  }
  const SecureStore = await import("expo-secure-store");
  await SecureStore.setItemAsync(ACCESS_KEY, access);
  await SecureStore.setItemAsync(REFRESH_KEY, refresh);
}

export async function clearTokens(): Promise<void> {
  accessToken = null;
  refreshToken = null;
  username = null;
  if (isWeb) {
    localStorage.removeItem(ACCESS_KEY);
    localStorage.removeItem(REFRESH_KEY);
    localStorage.removeItem(USERNAME_KEY);
    return;
  }
  const SecureStore = await import("expo-secure-store");
  await SecureStore.deleteItemAsync(ACCESS_KEY);
  await SecureStore.deleteItemAsync(REFRESH_KEY);
  await SecureStore.deleteItemAsync(USERNAME_KEY);
}
