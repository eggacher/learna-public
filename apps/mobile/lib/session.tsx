/**
 * 会话状态：登录/注册/登出与启动恢复。启动时乐观恢复（有 refresh 令牌即认为已登录），
 * 首次 API 调用若 401 则由 api 层静默刷新重放；刷新失败才回登录页（S1 拍板的 401 策略）。
 */
import React, {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { Platform } from "react-native";
import {
  apiFetch,
  onApiEvent,
  type TokenPair,
} from "./api";
import {
  clearTokens,
  currentRefreshToken,
  currentUsername,
  loadTokens,
  saveTokens,
  saveUsername,
} from "./tokens";
import { initPushDevice, unbindPushDevice } from "./push";

export type SessionStatus = "restoring" | "authenticated" | "unauthenticated";

interface SessionValue {
  status: SessionStatus;
  /** 当前登录用户名，用于「我的」页展示账号；恢复会话后从本地取回 */
  username: string | null;
  login: (username: string, password: string) => Promise<void>;
  register: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
}

const SessionContext = createContext<SessionValue | null>(null);

async function exchangeTokens(
  path: string,
  username: string,
  password: string,
): Promise<void> {
  const pair = await apiFetch<TokenPair>(path, {
    method: "POST",
    body: { username, password, deviceLabel: Platform.OS },
  });
  await saveTokens(pair.accessToken, pair.refreshToken);
  await saveUsername(username);
}

export function SessionProvider({ children }: React.PropsWithChildren) {
  const [status, setStatus] = useState<SessionStatus>("restoring");
  const [username, setUsername] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const startRestore = async () => {
      await loadTokens();
      // 乐观恢复：不做启动刷新，避免每次冷启动都烧一次轮换；
      // 令牌真过期时由首次 API 调用的静默刷新兑住。
      if (!cancelled) {
        setStatus(currentRefreshToken() ? "authenticated" : "unauthenticated");
        setUsername(currentUsername());
      }
    };
    void startRestore();
    const off = onApiEvent((event) => {
      if (event.type === "session-expired") {
        setStatus("unauthenticated");
      }
    });
    return () => {
      cancelled = true;
      off();
    };
  }, []);

  const value = useMemo<SessionValue>(
    () => ({
      status,
      username,
      login: async (accountName, password) => {
        await exchangeTokens("/api/v1/auth/login", accountName, password);
        setUsername(accountName);
        setStatus("authenticated");
      },
      register: async (accountName, password) => {
        await exchangeTokens("/api/v1/auth/register", accountName, password);
        setUsername(accountName);
        setStatus("authenticated");
      },
      logout: async () => {
        // 先解绑推送再吊销令牌：解绑要用当前令牌，清掉后就调不通了
        await unbindPushDevice();
        // 吊销当前设备的 refresh（best-effort）：断网时本地登出依然生效
        const refreshToken = currentRefreshToken();
        try {
          await apiFetch("/api/v1/auth/logout", {
            method: "POST",
            body: { refreshToken },
          });
        } catch {
          // 忽略：本地会话照常清理
        }
        await clearTokens();
        setUsername(null);
        setStatus("unauthenticated");
      },
    }),
    [status, username],
  );

  // 登录后上报推送设备：没账号就没有归属，提前注册只是白占设备表。
  // 失败不上报给用户（推送是增强能力），冷启动会重来。
  useEffect(() => {
    if (status === "authenticated") {
      void initPushDevice();
    }
  }, [status]);

  return (
    <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
  );
}

export function useSession(): SessionValue {
  const context = useContext(SessionContext);
  if (!context) throw new Error("SessionProvider missing");
  return context;
}
