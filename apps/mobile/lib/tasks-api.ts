/** 任务接口客户端：所有请求复用会话刷新和断网处理。 */
import type { CreateTaskRequest, DailyTaskReportResponse, FocusAchievementResponse, TaskSubject, TaskView, TodayTasksResponse } from '@learna/contracts'
import { apiFetch } from './api'

function tasksPath(childId: string): string {
  return `/api/v1/children/${encodeURIComponent(childId)}/tasks`
}

export function fetchFocusAchievement(childId: string): Promise<FocusAchievementResponse> {
  return apiFetch(`${tasksPath(childId)}/focus-achievement`)
}

export function fetchDailyTaskReport(childId: string, date: string): Promise<DailyTaskReportResponse> {
  return apiFetch(`${tasksPath(childId)}/daily-report?date=${encodeURIComponent(date)}`)
}

export function fetchTodayTasks(childId: string): Promise<TodayTasksResponse> {
  return apiFetch<TodayTasksResponse>(`${tasksPath(childId)}/today`)
}

export function createTask(childId: string, task: CreateTaskRequest): Promise<{ taskId: string }> {
  return apiFetch<{ taskId: string }>(tasksPath(childId), { method: 'POST', body: task })
}

/** 占用期间服务端要求带上凭据，证明是本设备在操作（PRD 7.3）。 */
export function completeTask(childId: string, taskId: string, leaseId?: string): Promise<TaskView> {
  return apiFetch<TaskView>(`${tasksPath(childId)}/${encodeURIComponent(taskId)}/complete`, {
    method: 'PATCH',
    body: leaseId ? { leaseId } : {},
  })
}

export function removeTask(childId: string, taskId: string, leaseId?: string): Promise<TaskView> {
  return apiFetch<TaskView>(`${tasksPath(childId)}/${encodeURIComponent(taskId)}`, {
    method: 'DELETE',
    body: leaseId ? { leaseId } : {},
  })
}

/** 调整预计用时：仅专注未开始时服务端接受；成功返回更新后的任务。 */
export function updateTaskEstimatedMinutes(childId: string, taskId: string, estimatedMinutes: number): Promise<TaskView> {
  return apiFetch<TaskView>(`${tasksPath(childId)}/${encodeURIComponent(taskId)}`, {
    method: 'PATCH',
    body: { estimatedMinutes },
  })
}

export function getTaskOccupancy(childId: string, taskId: string): Promise<{ occupancy: { deviceId: string; leaseId: string } | null }> {
  return apiFetch(`${tasksPath(childId)}/${encodeURIComponent(taskId)}/occupancy`)
}

export function forceReleaseTaskOccupancy(childId: string, taskId: string, leaseId: string): Promise<{ ok: boolean }> {
  return apiFetch(`${tasksPath(childId)}/${encodeURIComponent(taskId)}/occupancy/force-release`, { method: 'POST', body: { leaseId } })
}


export interface PhotoDraftItem {
  title: string
  subject: TaskSubject | null
  estimatedMinutes?: number
}

export function recognizeTaskPhoto(childId: string, image: FormData): Promise<{ items: PhotoDraftItem[] }> {
  return apiFetch(`${tasksPath(childId)}/photo-draft`, { method: 'POST', body: image })
}

export function createTasksFromPhoto(childId: string, items: CreateTaskRequest[], requestKey: string): Promise<{ taskIds: string[] }> {
  return apiFetch(`${tasksPath(childId)}/from-photo`, { method: 'POST', body: { items }, headers: { 'Idempotency-Key': requestKey } })
}
