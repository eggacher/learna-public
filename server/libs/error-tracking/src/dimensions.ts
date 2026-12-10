/** 错误分组维度允许列表：外部字符串必须映射为代码中固定值。 */
import { EVENT_TYPES } from '@learna/contracts'
import type { ErrorCategory } from './envelope'

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'OTHER'] as const
const ROUTES = [
  '/healthz', '/metrics', '/api/v1/*', '/unmatched',
  '/auth/register', '/auth/login', '/auth/refresh', '/auth/logout',
  '/children', '/children/:id', '/children/:id/review-limit',
  '/internal/children/:id/ownership', '/internal/children/:id/profile',
  '/internal/children/:id/notification-target', '/internal/children/:id/review-limit',
] as const
const PROBLEM_TYPES = [
  'OTHER', 'GATEWAY_UPSTREAM_ERROR', 'GRADING_GPU_PREVIEW_INVALID', 'TASK_DICTATION_PAYLOAD_BROKEN',
  'GRADING_TASK_SERVICE_UNAVAILABLE', 'MISTAKE_RECOGNITION_INVALID', 'MISTAKE_RECOGNITION_UNAVAILABLE',
  'MISTAKE_SOURCE_UNAVAILABLE', 'REVIEW_JUDGE_UNAVAILABLE', 'TASK_DICTATION_GRADE_PROVIDER_ERROR',
  'TASK_DICTATION_GRADE_PROVIDER_UNAVAILABLE', 'TASK_DICTATION_GRADE_RESULT_INVALID', 'TASK_PHOTO_PROVIDER_ERROR',
  'TASK_PHOTO_PROVIDER_UNAVAILABLE', 'TASK_PHOTO_RESULT_INVALID', 'TUTOR_TRANSCRIPTION_FAILED',
  'GRADING_GPU_PREVIEW_UNAVAILABLE', 'MISTAKE_RECOGNITION_NOT_CONFIGURED', 'REVIEW_MISTAKE_UNAVAILABLE',
  'TASK_DICTATION_PHOTO_NOT_CONFIGURED', 'TASK_PHOTO_NOT_CONFIGURED', 'TUTOR_TRANSCRIPTION_UNAVAILABLE',
  'GRADING_GPU_PREVIEW_TIMEOUT',
] as const
const JOBS = ['task.daily-rollover', 'review-reconcile', 'review-daily-plan', 'notify-weekly-report', 'notify-review-reminder', 'notify-device-cleanup', 'tutor-llm-call-cleanup', 'insight-weekly-report', 'insight-reconcile', 'other'] as const
const eventTypes: readonly string[] = Object.values(EVENT_TYPES)

export function httpDimensions(method: unknown, route: unknown, status: number, problemType?: unknown): string[] | null {
  if (!Number.isInteger(status) || status < 500 || status > 599 || route === '/healthz' || route === '/metrics') {
    return null
  }
  const safeMethod = typeof method === 'string' && (METHODS as readonly string[]).includes(method) ? method : 'OTHER'
  const safeRoute = typeof route === 'string' && (ROUTES as readonly string[]).includes(route) ? route : '/unmatched'
  const dimensions = [safeMethod, safeRoute, String(status)]
  if (problemType !== undefined) {
    dimensions.push(typeof problemType === 'string' && (PROBLEM_TYPES as readonly string[]).includes(problemType) ? problemType : 'OTHER')
  }
  return dimensions
}

export function mqDimensions(eventType: unknown): string[] | null {
  return typeof eventType === 'string' && eventTypes.includes(eventType) ? [eventType] : null
}

export function cronDimensions(name: unknown): string[] {
  return [typeof name === 'string' && (JOBS as readonly string[]).includes(name) ? name : 'other']
}

/** 最终出口独立验证所有维度，而不是信任上游构造器。 */
export function validateDimensions(category: ErrorCategory, dimensions: unknown[]): boolean {
  if (category === 'PROCESS_UNCAUGHT') {
    return dimensions.length === 0
  }
  if (category === 'MQ_HANDLER') {
    return dimensions.length === 1 && typeof dimensions[0] === 'string' && eventTypes.includes(dimensions[0])
  }
  if (category === 'CRON_ERROR') {
    return dimensions.length === 1 && typeof dimensions[0] === 'string' && (JOBS as readonly string[]).includes(dimensions[0])
  }
  if (category === 'HTTP_UNEXPECTED' || category === 'HTTP_PROBLEM') {
    const [method, route, status] = dimensions
    const typeValid = category === 'HTTP_UNEXPECTED'
      ? dimensions.length === 3
      : dimensions.length === 4 && typeof dimensions[3] === 'string' && (PROBLEM_TYPES as readonly string[]).includes(dimensions[3])
    return typeValid && typeof method === 'string' && (METHODS as readonly string[]).includes(method) &&
      typeof route === 'string' && (ROUTES as readonly string[]).includes(route) && route !== '/healthz' && route !== '/metrics' &&
      typeof status === 'string' && /^5\d\d$/.test(status)
  }
  return false
}
