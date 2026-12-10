/**
 * 报告完成事件：只带判定快照，不带任何图片地址。
 * 事件里没有 mistakeId —— 错题归属由 S5 用 reportId/frameId 自行映射，
 * 批改服务不替下游决定「哪道题该入库」。
 */
import type { EventEnvelope, GradingPhotoGradedPayload } from '@learna/contracts'
import { EVENT_TYPES } from '@learna/contracts'
import { makeEnvelope } from '@server/bus'

export interface GradedFrameSnapshot {
  frameId: string
  revision: number
  result: string
  question: string
  studentAnswer: string
  explanation: string
  errorReason: string | null
  knowledgePointName: string | null
}

export function photoGradedEvent(input: {
  reportId: string
  childId: string
  subject: string | null
  taskId: string | null
  frames: GradedFrameSnapshot[]
  traceId: string
}): EventEnvelope<GradingPhotoGradedPayload> {
  return makeEnvelope({
    eventType: EVENT_TYPES.gradingPhotoGraded,
    childId: input.childId,
    // 报告由孩子的提交触发，异步处理只是同一次请求的延续，故 actor 记为 CHILD。
    actor: { type: 'CHILD', id: input.childId },
    traceId: input.traceId,
    payload: {
      reportId: input.reportId,
      childId: input.childId,
      subject: input.subject,
      taskId: input.taskId,
      frames: input.frames,
    },
  })
}
