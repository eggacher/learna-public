/**
 * 前端 API 客户端：统一走 gateway，负责三件事——
 * ① problem+json 错误解析为 ApiError；② 401 静默刷新（single-flight，并发只刷一次，S1 拍板策略）；
 * ③ 网络失败广播 network-lost（全局断网提示，AC-055）、会话过期广播 session-expired（门禁跳登录）。
 */
import { clearTokens, currentAccessToken, currentRefreshToken, saveTokens } from "./tokens";

export const API_BASE_URL = process.env.EXPO_PUBLIC_API_BASE_URL ?? "http://localhost:3000";

/** 认证端点本身不附令牌、不做 401 刷新，避免登录失败被误判为会话过期。 */
const AUTH_PATHS = new Set([
  "/api/v1/auth/register",
  "/api/v1/auth/login",
  "/api/v1/auth/refresh",
  "/api/v1/auth/logout",
]);

export interface TokenPair {
  parentId: string;
  accessToken: string;
  refreshToken: string;
}

export interface Problem {
  status: number;
  type: string;
  title: string;
  detail?: string;
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly problem: Problem,
  ) {
    super(problem.detail ?? problem.title);
  }
}

export class NetworkLostError extends Error {
  constructor() {
    super("网络丢失了");
  }
}

type ApiEvent = { type: "network-lost" } | { type: "session-expired" };

const listeners = new Set<(event: ApiEvent) => void>();

export function onApiEvent(listener: (event: ApiEvent) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function emit(event: ApiEvent): void {
  for (const listener of [...listeners]) {
    listener(event);
  }
}

/** 把错误转成给家长看的一句话；表单错误提示与断网提示共用。 */
export function describeApiError(error: unknown): string {
  if (error instanceof NetworkLostError) {
    return "网络丢失了，请检查网络后重试。";
  }
  if (error instanceof ApiError) {
    const known: Record<string, string> = {
      ACCOUNT_USERNAME_TAKEN: "用户名已被占用，换一个试试。",
      ACCOUNT_USERNAME_INVALID: "用户名需为 3-32 个字符。",
      ACCOUNT_PASSWORD_INVALID: "密码需为 8 位以上。",
      ACCOUNT_INVALID_CREDENTIALS: "用户名或密码不正确。",
      ACCOUNT_REVIEW_LIMIT_OUT_OF_RANGE: "请输入 10–100 的整数。",
      ACCOUNT_NICKNAME_REQUIRED: "请填写孩子昵称。",
      ACCOUNT_GRADE_LEVEL_INVALID: "请选择年级。",
      TASK_LEASE_CHANGED: "设备占用已失效或任务正在其他设备上专注，请确认后重试。",
      TASK_OCCUPIED: "这个任务正在另一台设备上专注，先在那边结束或解除占用。",
      TASK_FOCUS_ACTIVE: "专注进行中，先结束这轮专注再调整时长。",
      TASK_OCCUPANCY_NOT_FOUND: "这个任务已经没有设备占用了。",
      TASK_SESSION_STATE_INVALID: "这次专注已经结束了，重新开始一次吧。",
      TASK_SESSION_SEQ_CONFLICT: "专注状态有点乱，建议重新开始一次。",
      MISTAKE_NOT_FOUND: "这道题已经不在错题本里了。",
      MISTAKE_SOURCE_NOT_ELIGIBLE: "这道题现在是正确的，不需要收录。",
      MISTAKE_SOURCE_REVISION_CONFLICT: "这道题刚被调整过，请刷新后再试。",
      MISTAKE_COLLECTION_EMPTY: "没有选中要收录的题目。",
      MISTAKE_COLLECTION_TOO_LARGE: "一次最多收录 10 道题，分批来吧。",
      MISTAKE_IDEMPOTENCY_KEY_REQUIRED: "请求缺少幂等键，请重新提交。",
      MISTAKE_IDEMPOTENCY_CONFLICT: "这次提交和之前的内容不一致，请刷新后重试。",
      MISTAKE_CLASSIFICATION_FAILED: "没能判断这道题的知识点，可以稍后单拍收录。",
      MISTAKE_CLASSIFIER_UNAVAILABLE: "知识点服务暂时不可用，稍后重试。",
      MISTAKE_RECOGNITION_INVALID: "这张图没识别出完整的题目，换一张或手动改一下。",
      MISTAKE_RECOGNITION_UNAVAILABLE: "识别服务暂时不可用，稍后重试。",
      MISTAKE_FILE_NOT_FOUND: "这张图已经过期了，重新拍一张吧。",
      GRADING_GPU_DRAFT_CONFLICT: "题框已在其他设备修改，请重新读取后再保存。",
      GRADING_GPU_DRAFT_INVALID: "题框范围无效，请调整后再保存。",
      // 小书童：孩子会直接看到这些话，写短、写具体，别甩术语
      TUTOR_SESSION_NOT_FOUND: "这个对话不在了，回到解惑页重新开一个吧。",
      TUTOR_SESSION_CLOSED: "这个对话已经结束了，重新开一个吧。",
      TUTOR_TASK_CONTEXT_REQUIRED: "这次求助缺少任务信息，回到专注页再试一次。",
      TUTOR_MESSAGE_INVALID: "先写点什么或者发张题图吧。",
      TUTOR_AUDIO_NOT_FOUND: "这段录音不在了，重新录一次吧。",
      TUTOR_TRANSCRIPTION_UNAVAILABLE: "语音识别暂时用不了，先打字吧。",
      TUTOR_TRANSCRIPTION_FAILED: "这次没识别成功，可以重试或直接打字。",
      TUTOR_TRANSCRIPTION_EMPTY: "这段录音没听清，再说一次或直接打字。",
      TUTOR_AUDIO_TOO_LARGE: "录音太长了，说短一点再试。",
      TUTOR_AUDIO_INVALID: "这段录音没录上，重新录一次吧。",
      TUTOR_IMAGE_INVALID: "这张图看不清，重拍一张或换个格式。",
      TUTOR_IMAGE_TOO_LARGE: "图片太大了，重拍一张吧。",
      TUTOR_REPLY_NOT_FAILED: "这条消息不用重试，看看下面的回复。",
      TUTOR_IDEMPOTENCY_CONFLICT: "这次发送和刚才的不一样，刷新后再试。",
    };
    return known[error.problem.type] ?? error.problem.detail ?? "出了点问题，请稍后再试。";
  }
  return "出了点问题，请稍后再试。";
}

async function readProblem(response: Response): Promise<Problem> {
  const fallback: Problem = {
    status: response.status,
    type: "UNKNOWN",
    title: response.ok ? "OK" : "请求失败",
  };
  try {
    const body: unknown = await response.json();
    if (typeof body === "object" && body !== null && "type" in body && typeof (body as Problem).type === "string") {
      const parsed = body as Problem;
      return {
        status: parsed.status ?? response.status,
        type: parsed.type,
        title: parsed.title ?? fallback.title,
        detail: parsed.detail,
      };
    }
  } catch {
    // 响应体不是 JSON，用兜底文案
  }
  return fallback;
}

type RefreshOutcome = "ok" | "expired" | "offline";

let refreshing: Promise<RefreshOutcome> | null = null;

async function runRefresh(): Promise<RefreshOutcome> {
  const token = currentRefreshToken();
  if (!token) {
    await clearTokens();
    emit({ type: "session-expired" });
    return "expired";
  }
  let response: Response;
  try {
    response = await rawFetch("/api/v1/auth/refresh", {
      method: "POST",
      body: { refreshToken: token },
    });
  } catch {
    // 断网时不清令牌，网络恢复后可继续用会话
    return "offline";
  }
  if (!response.ok) {
    // 5xx 是服务端临时故障（网关重启、上游抖动的几秒窗口），不是会话失效——
    // 登出是高代价动作，不能被服务端抖动触发。保留令牌按断网处理，
    // 服务恢复后下次 401 会自动重试刷新；只有凭据真失效才清令牌。
    if (response.status >= 500) {
      return "offline";
    }
    await clearTokens();
    emit({ type: "session-expired" });
    return "expired";
  }
  const pair = (await response.json()) as TokenPair;
  await saveTokens(pair.accessToken, pair.refreshToken);
  return "ok";
}

/** 刷新会话：并发 401 只触发一次真实刷新，其余共享同一结果。 */
export function refreshSession(): Promise<RefreshOutcome> {
  if (!refreshing) {
    refreshing = runRefresh().finally(() => {
      refreshing = null;
    });
  }
  return refreshing;
}

export interface ApiRequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  headers?: Record<string, string>;
}

/** 图片表单由 fetch 生成 multipart 边界，其他请求沿用 JSON。 */
function requestBody(body: unknown): { headers: Record<string, string>; body: BodyInit | undefined } {
  if (body instanceof FormData) {
    return { headers: {}, body };
  }
  return { headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) };
}

async function rawFetch(path: string, options: ApiRequestOptions): Promise<Response> {
  const payload = requestBody(options.body);
  return fetch(API_BASE_URL + path, {
    method: options.method ?? "GET",
    headers: payload.headers,
    body: payload.body,
  });
}

async function parseBody<T>(response: Response): Promise<T> {
  const text = await response.text();
  return text ? (JSON.parse(text) as T) : (undefined as T);
}

export async function apiFetch<T>(path: string, options: ApiRequestOptions = {}, allowRefresh = true): Promise<T> {
  const token = currentAccessToken();
  let response: Response;
  const payload = requestBody(options.body);
  try {
    response = await fetch(API_BASE_URL + path, {
      method: options.method ?? "GET",
      headers: {
        ...payload.headers,
        ...options.headers,
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: payload.body,
    });
  } catch (error) {
    // 断网提示对用户够用，但排障需要真实原因（域名/证书/超时），一并打出来。
    console.warn("[api] 请求失败", path, error instanceof Error ? error.message : String(error));
    emit({ type: "network-lost" });
    throw new NetworkLostError();
  }
  // 令牌过期：静默刷新一次后重放原请求（登录端点除外——那是凭据问题不是会话问题；仅重放一次防循环）
  if (allowRefresh && response.status === 401 && !AUTH_PATHS.has(path)) {
    const outcome = await refreshSession();
    if (outcome === "ok") {
      return apiFetch<T>(path, options, false);
    }
    if (outcome === "offline") {
      emit({ type: "network-lost" });
      throw new NetworkLostError();
    }
  }
  if (!response.ok) {
    throw new ApiError(response.status, await readProblem(response));
  }
  return parseBody<T>(response);
}
