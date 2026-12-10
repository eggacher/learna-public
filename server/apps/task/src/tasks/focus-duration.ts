/**
 * 专注时长结算：只读迁移日志，纯函数便于单元测试与跨日收口复用。
 * 口径（S3 卡已拍板）：专注 = RUNNING 区间之和；求助 = PAUSED_FOR_HELP 区间之和；
 * BACKGROUND/LOCK 暂停不计入两者。
 */

export type FocusAction = 'STARTED' | 'PAUSED' | 'RESUMED' | 'FINISHED'

export interface FocusTransitionLike {
  seq: number
  action: string
  reason: string | null
  occurredAt: Date
}

export interface FocusDurations {
  focusDurationSec: number
  helpDurationSec: number
}

type IntervalKind = 'FOCUS' | 'HELP' | 'IDLE'

/** 暂停原因决定会话落入哪种区间：求助单独计时，切后台/锁屏两者都不计。 */
function pausedKindOf(reason: string | null): IntervalKind {
  return reason === 'HELP' ? 'HELP' : 'IDLE'
}

function secondsBetween(from: Date, to: Date): number {
  const elapsed = Math.floor((to.getTime() - from.getTime()) / 1000)
  return elapsed > 0 ? elapsed : 0
}

/**
 * 按 seq 顺序重放迁移，累计各区间时长。
 * 同一 seq 只保留首条（重复上报不应重复计时），时间倒退的区间按 0 计。
 */
export function settleFocusDurations(
  transitions: FocusTransitionLike[],
  startedAt: Date,
  finishedAt: Date,
): FocusDurations {
  const ordered = [...transitions].sort((left, right) => left.seq - right.seq)
  const seenSeq = new Set<number>()
  let kind: IntervalKind = 'FOCUS'
  let intervalStart = startedAt
  let focusDurationSec = 0
  let helpDurationSec = 0

  const closeInterval = (at: Date) => {
    const elapsed = secondsBetween(intervalStart, at)
    if (kind === 'FOCUS') {
      focusDurationSec += elapsed
    }
    if (kind === 'HELP') {
      helpDurationSec += elapsed
    }
  }

  for (const transition of ordered) {
    if (seenSeq.has(transition.seq)) {
      continue
    }
    seenSeq.add(transition.seq)

    // 补报时刻可能早于会话起点或晚于收口时刻，统一钳入合法区间。
    const at = clampMoment(transition.occurredAt, startedAt, finishedAt)

    if (transition.action === 'PAUSED') {
      closeInterval(at)
      kind = pausedKindOf(transition.reason)
      intervalStart = at
      continue
    }
    if (transition.action === 'RESUMED') {
      closeInterval(at)
      kind = 'FOCUS'
      intervalStart = at
      continue
    }
    if (transition.action === 'FINISHED') {
      closeInterval(at)
      kind = 'IDLE'
      intervalStart = at
    }
  }

  // 日志里没有 FINISHED（如跨日强制收口）时，按收口时刻补齐最后一段。
  if (kind !== 'IDLE') {
    closeInterval(finishedAt)
  }
  return { focusDurationSec, helpDurationSec }
}

/** 把客户端补报的时刻钳制在会话区间内，避免时钟偏移拉长计时。 */
export function clampMoment(moment: Date, notBefore: Date, notAfter: Date): Date {
  if (moment.getTime() < notBefore.getTime()) {
    return notBefore
  }
  if (moment.getTime() > notAfter.getTime()) {
    return notAfter
  }
  return moment
}
