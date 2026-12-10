/** 校验创建任务的输入，避免不合法数据进入任务表。 */
import { ProblemError } from '@server/http'
import { TASK_SUBJECT_VALUES, type CreateTaskRequest, type TaskSubject, type UpdateTaskRequest } from '@learna/contracts'

export function validateCreateTask(input: unknown): CreateTaskRequest {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new ProblemError(400, 'TASK_INPUT_INVALID', '任务内容格式无效')
  }
  const task = input as Record<string, unknown>
  if (typeof task.title !== 'string' || !task.title.trim()) {
    throw new ProblemError(400, 'TASK_TITLE_REQUIRED', '任务名称必填')
  }
  if (!isTaskSubject(task.subject)) {
    throw new ProblemError(400, 'TASK_SUBJECT_INVALID', '学科不在支持范围内')
  }
  if (task.type !== undefined && task.type !== 'REGULAR' && task.type !== 'DAILY') {
    throw new ProblemError(400, 'TASK_TYPE_INVALID', '任务类型无效')
  }
  if (
    task.estimatedMinutes != null &&
    (typeof task.estimatedMinutes !== 'number' ||
      !Number.isInteger(task.estimatedMinutes) ||
      task.estimatedMinutes < 10 ||
      task.estimatedMinutes > 30)
  ) {
    throw new ProblemError(400, 'TASK_ESTIMATED_MINUTES_INVALID', '预计用时需为 10–30 分钟的整数')
  }
  if (
    task.reminderTime != null &&
    (typeof task.reminderTime !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(task.reminderTime))
  ) {
    throw new ProblemError(400, 'TASK_REMINDER_TIME_INVALID', '提醒时间须为 HH:mm')
  }
  return {
    title: task.title.trim(),
    subject: task.subject,
    type: task.type ?? 'REGULAR',
    estimatedMinutes: task.estimatedMinutes == null ? null : (task.estimatedMinutes as number),
    reminderTime: task.reminderTime == null ? null : (task.reminderTime as string),
  }
}

/** 校验调整任务输入：当前只开放预计用时，口径与创建一致（10–30 分钟整数）。 */
export function validateUpdateTask(input: unknown): UpdateTaskRequest {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new ProblemError(400, 'TASK_INPUT_INVALID', '任务内容格式无效')
  }
  const task = input as Record<string, unknown>
  if (
    typeof task.estimatedMinutes !== 'number' ||
    !Number.isInteger(task.estimatedMinutes) ||
    task.estimatedMinutes < 10 ||
    task.estimatedMinutes > 30
  ) {
    throw new ProblemError(400, 'TASK_ESTIMATED_MINUTES_INVALID', '预计用时需为 10–30 分钟的整数')
  }
  return { estimatedMinutes: task.estimatedMinutes }
}

/** 类型守卫：把 unknown 窄化为契约枚举，避免用类型断言把任意字符串当成合法学科。 */
export function isTaskSubject(value: unknown): value is TaskSubject {
  return typeof value === 'string' && (TASK_SUBJECT_VALUES as readonly string[]).includes(value)
}
