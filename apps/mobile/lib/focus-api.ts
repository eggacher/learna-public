/** 专注会话接口客户端：所有请求复用会话刷新和断网处理。 */
import type {
  FocusHistoryResponse,
  FocusPauseReason,
  FocusSessionView,
  OccupancyHeartbeatResponse,
  StartFocusSessionResponse,
} from "@learna/contracts";
import { apiFetch } from "./api";

function focusPath(childId: string, taskId: string): string {
  return `/api/v1/children/${encodeURIComponent(childId)}/tasks/${encodeURIComponent(taskId)}/focus-sessions`;
}

export function startFocusSession(childId: string, taskId: string, deviceId: string, plannedMinutes?: number): Promise<StartFocusSessionResponse> {
  return apiFetch<StartFocusSessionResponse>(focusPath(childId, taskId), { method: "POST", body: { deviceId, plannedMinutes } });
}

export function pauseFocusSession(
  childId: string,
  taskId: string,
  sessionId: string,
  input: { reason: FocusPauseReason; seq: number; occurredAt: string },
): Promise<FocusSessionView> {
  return apiFetch<FocusSessionView>(`${focusPath(childId, taskId)}/${encodeURIComponent(sessionId)}/pause`, {
    method: "PATCH",
    body: input,
  });
}

export function resumeFocusSession(
  childId: string,
  taskId: string,
  sessionId: string,
  input: { seq: number; occurredAt: string },
): Promise<FocusSessionView> {
  return apiFetch<FocusSessionView>(`${focusPath(childId, taskId)}/${encodeURIComponent(sessionId)}/resume`, {
    method: "PATCH",
    body: input,
  });
}

export function finishFocusSession(
  childId: string,
  taskId: string,
  sessionId: string,
  input: { seq: number; occurredAt: string },
): Promise<FocusSessionView> {
  return apiFetch<FocusSessionView>(`${focusPath(childId, taskId)}/${encodeURIComponent(sessionId)}/finish`, {
    method: "PATCH",
    body: input,
  });
}

export function heartbeatTaskOccupancy(
  childId: string,
  taskId: string,
  deviceId: string,
): Promise<OccupancyHeartbeatResponse> {
  return apiFetch<OccupancyHeartbeatResponse>(
    `/api/v1/children/${encodeURIComponent(childId)}/tasks/${encodeURIComponent(taskId)}/occupancy/heartbeat`,
    { method: "PUT", body: { deviceId } },
  );
}

export function getFocusHistory(childId: string, taskId: string, date?: string, cursor?: string): Promise<FocusHistoryResponse> {
  const params = new URLSearchParams();
  if (date) { params.set("date", date); }
  if (cursor) { params.set("cursor", cursor); }
  const query = params.toString();
  return apiFetch<FocusHistoryResponse>(`${focusPath(childId, taskId)}${query ? `?${query}` : ""}`);
}
