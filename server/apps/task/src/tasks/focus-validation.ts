/** 专注会话与设备占用的输入校验；body 一律以 unknown 进入，此处窄化。 */
import { ProblemError } from '@server/http'
import type { FocusPauseReason } from '@learna/contracts'

export function validateDeviceId(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 128) {
    throw new ProblemError(400, 'TASK_DEVICE_ID_INVALID', '设备标识无效')
  }
  return value
}

/**
 * seq 是会话内单调递增的整数，用于识别重试与乱序补报；
 * 允许从 1 起的任意正整数，不要求连续（切后台时可能跳号）。
 * 上限取 INT4 边界：库里的 seq 是 integer，越界会变成 500 而不是 400。
 */
export const MAX_SEQ = 2_147_483_647

export function validateSeq(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > MAX_SEQ) {
    throw new ProblemError(400, 'TASK_SEQ_INVALID', '迁移序号无效')
  }
  return value
}

export function validatePauseReason(value: unknown): FocusPauseReason {
  if (value !== 'BACKGROUND' && value !== 'LOCK' && value !== 'HELP') {
    throw new ProblemError(400, 'TASK_PAUSE_REASON_INVALID', '暂停原因无效')
  }
  return value
}

/** 缺省返回 null，由服务端用接收时刻补齐；解析失败视为非法输入。 */
export function validateOccurredAt(value: unknown): Date | null {
  if (value === undefined || value === null) {
    return null
  }
  if (typeof value !== 'string') {
    throw new ProblemError(400, 'TASK_OCCURRED_AT_INVALID', '上报时刻格式无效')
  }
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) {
    throw new ProblemError(400, 'TASK_OCCURRED_AT_INVALID', '上报时刻格式无效')
  }
  return parsed
}
