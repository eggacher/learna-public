/** 专注时长结算口径（S3 卡已拍板）：专注 = RUNNING 区间，求助 = PAUSED_FOR_HELP 区间。 */
import { test } from 'vitest'
import assert from 'node:assert/strict'
import { clampMoment, settleFocusDurations } from '../src/tasks/focus-duration'

const startedAt = new Date('2026-10-30T01:00:00Z')

function at(seconds: number): Date {
  return new Date(startedAt.getTime() + seconds * 1000)
}

test('AC-031：没有暂停时全部计入专注，求助为 0', () => {
  const result = settleFocusDurations([], startedAt, at(600))
  assert.deepEqual(result, { focusDurationSec: 600, helpDurationSec: 0 })
})

test('AC-002/032：求助区间单独计时，不计入专注', () => {
  const result = settleFocusDurations(
    [
      { seq: 1, action: 'STARTED', reason: null, occurredAt: at(0) },
      { seq: 2, action: 'PAUSED', reason: 'HELP', occurredAt: at(300) },
      { seq: 3, action: 'RESUMED', reason: null, occurredAt: at(480) },
      { seq: 4, action: 'FINISHED', reason: null, occurredAt: at(900) },
    ],
    startedAt,
    at(900),
  )
  assert.deepEqual(result, { focusDurationSec: 720, helpDurationSec: 180 })
})

test('AC-031：切后台与锁屏的暂停两段都不计', () => {
  const result = settleFocusDurations(
    [
      { seq: 1, action: 'STARTED', reason: null, occurredAt: at(0) },
      { seq: 2, action: 'PAUSED', reason: 'BACKGROUND', occurredAt: at(120) },
      { seq: 3, action: 'RESUMED', reason: null, occurredAt: at(600) },
      { seq: 4, action: 'PAUSED', reason: 'LOCK', occurredAt: at(700) },
      { seq: 5, action: 'RESUMED', reason: null, occurredAt: at(900) },
      { seq: 6, action: 'FINISHED', reason: null, occurredAt: at(960) },
    ],
    startedAt,
    at(960),
  )
  assert.deepEqual(result, { focusDurationSec: 280, helpDurationSec: 0 })
})

test('重复 seq 只保留首条，重试不重复计时', () => {
  const once = settleFocusDurations(
    [
      { seq: 1, action: 'STARTED', reason: null, occurredAt: at(0) },
      { seq: 2, action: 'PAUSED', reason: 'HELP', occurredAt: at(60) },
      { seq: 3, action: 'RESUMED', reason: null, occurredAt: at(120) },
    ],
    startedAt,
    at(180),
  )
  const duplicated = settleFocusDurations(
    [
      { seq: 1, action: 'STARTED', reason: null, occurredAt: at(0) },
      { seq: 2, action: 'PAUSED', reason: 'HELP', occurredAt: at(60) },
      { seq: 2, action: 'PAUSED', reason: 'HELP', occurredAt: at(60) },
      { seq: 3, action: 'RESUMED', reason: null, occurredAt: at(120) },
    ],
    startedAt,
    at(180),
  )
  assert.deepEqual(duplicated, once)
})

test('按 seq 重放而不是按上报顺序：乱序补报不影响结果', () => {
  const ordered = settleFocusDurations(
    [
      { seq: 2, action: 'PAUSED', reason: 'HELP', occurredAt: at(60) },
      { seq: 1, action: 'STARTED', reason: null, occurredAt: at(0) },
      { seq: 3, action: 'RESUMED', reason: null, occurredAt: at(120) },
    ],
    startedAt,
    at(180),
  )
  assert.deepEqual(ordered, { focusDurationSec: 120, helpDurationSec: 60 })
})

test('补报时刻早于会话起点时钳到起点，不产生负数或倒扣', () => {
  const result = settleFocusDurations(
    [
      { seq: 1, action: 'STARTED', reason: null, occurredAt: at(0) },
      { seq: 2, action: 'PAUSED', reason: 'HELP', occurredAt: new Date('2026-10-29T00:00:00Z') },
      { seq: 3, action: 'RESUMED', reason: null, occurredAt: at(60) },
    ],
    startedAt,
    at(120),
  )
  assert.deepEqual(result, { focusDurationSec: 60, helpDurationSec: 60 })
})

test('日志缺少 FINISHED 时按收口时刻补齐最后一段', () => {
  const result = settleFocusDurations(
    [
      { seq: 1, action: 'STARTED', reason: null, occurredAt: at(0) },
      { seq: 2, action: 'PAUSED', reason: 'HELP', occurredAt: at(60) },
    ],
    startedAt,
    at(300),
  )
  assert.deepEqual(result, { focusDurationSec: 60, helpDurationSec: 240 })
})

test('clampMoment 把越界时刻收进会话区间', () => {
  assert.equal(clampMoment(at(-10), startedAt, at(60)).getTime(), startedAt.getTime())
  assert.equal(clampMoment(at(90), startedAt, at(60)).getTime(), at(60).getTime())
  assert.equal(clampMoment(at(30), startedAt, at(60)).getTime(), at(30).getTime())
})
