/**
 * 极光推送接入（S9 C 步）：初始化 SDK、上报 RegistrationID、登出解绑、点击路由、权限判断。
 *
 * 四件事刻意分开，因为它们的时机不同：
 * 1. `initPushDevice` 在**登录后**调：没账号就没有归属，提前注册只是白占一张设备表；
 * 2. `unbindPushDevice` 在**登出时**调：解绑后这台设备立刻收不到这个账号的推送；
 * 3. `listenPushOpen` 在**根布局挂载时**调一次：冷启动与热启动的点击都从这里进；
 * 4. `readPushPermission` 只**读**权限不弹窗：弹窗时机交给页面决定，避免一进 App 就被拦。
 *
 * 三处失败都只记日志不抛给业务：推送是增强能力，注册不上不该让登录/首页失败。
 * 隐私纪律：这里只上报极光分配的 registrationId，不设别名/标签（S9 拍板 #5），
 * 也不读推送内容做任何展示——横幅文案由服务端固定模板给出。
 */
import { Platform } from "react-native";
import Constants from "expo-constants";
import { apiFetch } from "./api";
import type {
  NotifyPushExtras,
  RegisterNotifyDeviceResponse,
} from "@learna/contracts";

/** web 端没有推送原生模块（e2e 也跑在 web），整体空转。 */
const isWeb = Platform.OS === "web";

/** 点击后要跳到哪：由根布局注入 expo-router 的 push，避免本模块依赖路由实现。
 *  childId 是推送所属孩子：多孩家庭由桥接层先把选中档案切过去，本模块不碰全局状态。 */
type Navigator = (route: string, childId?: string) => void;

let navigatorRef: Navigator | null = null;
let openListenerReady = false;
let loadingSdk: Promise<JpushModule | null> | null = null;

/** jpush-react-native 的最小形状：只声明真正用到的方法，避免依赖其完整类型。 */
interface JpushModule {
  init(params: { appKey: string; channel: string; production: boolean }): void;
  setLoggerEnable(enable: boolean): void;
  getRegistrationID(callback: (result: { registerID: string }) => void): void;
  addNotificationListener(
    callback: (result: {
      extras: Record<string, string>;
      notificationEventType: "notificationArrived" | "notificationOpened";
    }) => void,
  ): void;
  /** native 回传裸整数（1=开 0=关），不是布尔对象；JS 侧按真值判断 */
  isNotificationEnabled(callback: (enabled: unknown) => void): void;
}

/**
 * 动态加载原生模块：模块未链接（如纯 web 或还没重编译 dev client）时返回 null，
 * 让上层安静降级，而不是在启动时报一个看不懂的原生模块错误。
 */
async function loadSdk(): Promise<JpushModule | null> {
  if (isWeb) {
    return null;
  }
  if (!loadingSdk) {
    loadingSdk = (async () => {
      try {
        const raw = (await import("jpush-react-native")) as unknown as Record<string, unknown>;
        const resolved = (typeof raw.init === "function" ? raw : raw.default) as JpushModule | undefined;
        return resolved && typeof resolved.init === "function" ? resolved : null;
      } catch {
        return null;
      }
    })();
  }
  return loadingSdk;
}

/**
 * AppKey 来源：环境变量优先（`apps/mobile/.env.local`），其次 `app.json` 的 `expo.extra.jpushAppKey`。
 *
 * 为何两处都支持：Expo 只读 app 目录下的 .env，而 `.env*.local` 已被 gitignore，
 * 新环境克隆下来会静默没有推送。AppKey 是公开标识（会被打进安装包，不是密钥），
 * 想随仓库可复现就填 app.json extra；不想入库就继续用 .env.local。
 * Master Secret 绝不能出现在这两处——它只给 notify 服务用。
 */
function appKey(): string {
  const fromEnv = process.env.EXPO_PUBLIC_JPUSH_APP_KEY ?? "";
  if (fromEnv) {
    return fromEnv;
  }
  const fromExtra = Constants.expoConfig?.extra?.jpushAppKey;
  return typeof fromExtra === "string" ? fromExtra : "";
}

/** 通道名只用于极光后台分渠道统计，与业务无关；改成常量避免误以为是配置项。 */
const CHANNEL = "default";

/**
 * 初始化 SDK 并上报设备。
 * 幂等：服务端按「同账号同 registrationId」只刷心跳，重复调用不会堆设备行。
 */
export async function initPushDevice(): Promise<void> {
  const sdk = await loadSdk();
  const key = appKey();
  if (!sdk || !key) {
    // 未配置 AppKey（本地/测试环境）就安静跳过：推送不是本地开发的前置条件
    return;
  }

  try {
    sdk.setLoggerEnable(__DEV__);
    sdk.init({ appKey: key, channel: CHANNEL, production: !__DEV__ });
  } catch (error) {
    console.warn("[push] SDK 初始化失败", error);
    return;
  }

  const registrationId = await waitRegistrationId(sdk);
  if (!registrationId) {
    // 10 秒还拿不到，基本就是配置问题（典型：控制台未登记安卓包名，SDK 报 1009），
    // 再等也不会好：如实放弃，不编一个假 ID 去上报
    console.warn("[push] 未能获取 RegistrationID，本次不上报设备");
    return;
  }

  try {
    await apiFetch<RegisterNotifyDeviceResponse>("/api/v1/notify/devices", {
      method: "POST",
      body: { registrationId, platform: Platform.OS === "ios" ? "IOS" : "ANDROID" },
      // 同一台设备的重复上报视为同一次请求：弱网重试不会在服务端留下多行
      headers: { "idempotency-key": `push-register-${registrationId}` },
    });
  } catch (error) {
    // 上报失败只影响这台设备能不能收到提醒；下次冷启动会重来
    console.warn("[push] 设备上报失败", error);
  }
}

/** 登出时解绑：此后这台设备不再收这个账号的推送。 */
export async function unbindPushDevice(): Promise<void> {
  const sdk = await loadSdk();
  if (!sdk) {
    return;
  }
  const registrationId = await readRegistrationId(sdk);
  if (!registrationId) {
    return;
  }
  try {
    await apiFetch(`/api/v1/notify/devices/${encodeURIComponent(registrationId)}`, {
      method: "DELETE",
    });
  } catch (error) {
    // 断网时解绑失败：登录态已经清掉了，服务端的设备行会在 90 天后自动清理
    console.warn("[push] 设备解绑失败", error);
  }
}

/**
 * 点击监听（只在根布局挂一次）。
 * 冷启动与热启动都走 `notificationOpened`：安卓侧点击通知会带起 Intent，
 * SDK 把 extras 通过同一个回调交出来，所以不需要单独处理启动参数。
 */
export function listenPushOpen(navigate: Navigator): () => void {
  navigatorRef = navigate;
  if (isWeb || openListenerReady) {
    return () => {
      navigatorRef = null;
    };
  }

  void (async () => {
    const sdk = await loadSdk();
    if (!sdk) {
      return;
    }
    openListenerReady = true;
    sdk.addNotificationListener((result) => {
      if (result.notificationEventType !== "notificationOpened") {
        return;
      }
      routeFromExtras(result.extras);
    });
  })();

  return () => {
    navigatorRef = null;
  };
}

/**
 * extras → 路由。
 * 只认契约里的 `route`，且只接受站内相对路径：extras 来自推送通道，
 * 不能凭它跳到任意外部地址（也避免把推送做成任意深链入口）。
 */
function routeFromExtras(extras: Record<string, string>): void {
  const target = extras as Partial<NotifyPushExtras>;
  const route = typeof target.route === "string" ? target.route : "";
  if (!route.startsWith("/")) {
    // 没有 payload 或形状不对：兜底只打开 App，不猜页面
    return;
  }
  const childId = typeof target.childId === "string" && target.childId ? target.childId : undefined;
  navigatorRef?.(route, childId);
}

/** 读当前通知权限（不弹窗）。用于「权限关闭时给一次温和引导」。 */
export async function readPushPermission(): Promise<"granted" | "denied" | "unknown"> {
  const sdk = await loadSdk();
  if (!sdk) {
    return "unknown";
  }
  return new Promise((resolve) => {
    try {
      // native 回传裸整数（1=开 0=关），不是布尔对象
      sdk.isNotificationEnabled((enabled) => resolve(enabled ? "granted" : "denied"));
    } catch {
      resolve("unknown");
    }
  });
}

/** 取 RegistrationID：SDK 未注册成功时返回空串。 */
function readRegistrationId(sdk: JpushModule): Promise<string> {
  return new Promise((resolve) => {
    try {
      sdk.getRegistrationID((result) => resolve(result?.registerID ?? ""));
    } catch {
      resolve("");
    }
  });
}

/**
 * 短轮询取 RegistrationID：极光注册在原生层异步完成，JS 侧只能反复问。
 *
 * 预算 10 秒（10 次 × 1 秒）：实测首次注册多 1~3 秒内完成；
 * 超过 10 秒基本是配置问题（典型：控制台未登记安卓包名，SDK 报 errcode 1009），
 * 再等也不会好——如实放弃，等用户修好配置后下次启动自然就能上报。
 */
async function waitRegistrationId(sdk: JpushModule): Promise<string> {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const registrationId = await readRegistrationId(sdk);
    if (registrationId) {
      return registrationId;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return "";
}
