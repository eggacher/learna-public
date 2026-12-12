/**
 * 写页面这一跳的答案解读：模型给回的东西先分成三类——正当回答「这道题不适合动画」、
 * 没给页面的软失败（空响应、超时、不是完整 JSON）、拿到了页面。
 * 软失败由 shapeChecks 当成第一条问题报出来，编排与检查重写只认这几类，不各自再去看原始字段。
 */
import type { FreePageAnswer } from './static-checks'

/** 供编排用的写页面答案视图：visualizable:false 是正当回答（这道题不适合动画），不是检查失败。 */
export type WriteAttempt =
  | { kind: 'not-visualizable'; reason: string }
  | { kind: 'answer'; answer: FreePageAnswer }

export function asWriteAttempt(raw: unknown): WriteAttempt {
  if (!raw || typeof raw !== 'object') {
    return { kind: 'answer', answer: raw as FreePageAnswer }
  }
  const record = raw as Record<string, unknown>
  if (record.visualizable === false) {
    return { kind: 'not-visualizable', reason: typeof record.reason === 'string' && record.reason ? record.reason : '这道题不合适用动画来讲' }
  }
  return { kind: 'answer', answer: record as FreePageAnswer }
}

/** 软失败的值：按 FreePageAnswer 的形状带回 writeFailed/writeFailure，检查把它当成一条问题退回重写。 */
export type WriteSoftFailure = Required<Pick<FreePageAnswer, 'writeFailed' | 'writeFailure'>>

/**
 * 把写页面的异常翻成软失败。不往上抛——抛出去等于整次动画判死，而这条路上本来就还有一次重写机会。
 * 只有写页面走这里：解题失败仍当错误抛出，那一跳没有「重写」可退。
 */
export function writeSoftFailureOf(error: unknown): WriteSoftFailure {
  const message = error instanceof Error ? error.message : String(error)
  const note = message.includes('EMPTY_CONTENT')
    ? '模型没有返回内容'
    : message.includes('TRUNCATED')
      ? '模型返回的内容被截断'
      : '模型调用没成功'
  return { writeFailed: true, writeFailure: note }
}
