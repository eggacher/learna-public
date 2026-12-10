/**
 * 请求字段窄化：body 以 unknown 接收，这里逐字段校验并给出明确的 TUTOR_* 错误码（D5）。
 * body 校验失败一律 400，不猜字段含义、不做隐式默认。
 */
import type { TutorSessionType } from '@learna/contracts'
import { ProblemError } from '@server/http'
import { isAnimationOnlyRequest } from '../animation/animation-request'

/** 消息正文上限：够一段题意/追问，又不会把提示词预算撑爆（拍板 #14）。 */
export const MESSAGE_TEXT_MAX = 2000
/** 会话标题摘要上限：列表是一行摘要，不展示全文。 */
export const SESSION_TITLE_MAX = 30

export interface ParsedCreateSession {
  type: TutorSessionType
  taskId: string | null
  taskTitle: string | null
  subject: string | null
}

export function parseCreateSession(body: Record<string, unknown>): ParsedCreateSession {
  const type = parseSessionType(body.type)
  const taskId = optionalText(body.taskId, 'TUTOR_TASK_CONTEXT_INVALID', 64)
  const taskTitle = optionalText(body.taskTitle, 'TUTOR_TASK_CONTEXT_INVALID', SESSION_TITLE_MAX * 2)
  const subject = optionalText(body.subject, 'TUTOR_TASK_CONTEXT_INVALID', 32)

  if (type === 'FOCUS_HELP') {
    // 任务上下文是专注求助的全部意义（拍板 #1）：缺了就不建，不建「没有背景」的求助会话。
    if (!taskId) {
      throw new ProblemError(400, 'TUTOR_TASK_CONTEXT_REQUIRED', '专注求助必须携带任务标识')
    }
    if (!taskTitle) {
      throw new ProblemError(400, 'TUTOR_TASK_CONTEXT_REQUIRED', '专注求助必须携带任务标题')
    }
  }
  return { type, taskId, taskTitle, subject }
}

export function parseSessionType(raw: unknown): TutorSessionType {
  if (raw === 'GENERAL_CHAT' || raw === 'FOCUS_HELP') return raw
  throw new ProblemError(400, 'TUTOR_SESSION_TYPE_INVALID', '会话类型无效')
}

export interface ParsedSendMessage {
  text: string
  imageId: string | null
  /**
   * 要完整解法（拍板 #2）：「还是不会」按钮的固定载荷，不带正文；孩子发的独立动画句（「用个动画给我讲讲吧」）
   * 在入口等同处理，正文同样为空、题面取上一轮（S18 拍板 #3、#15）。带了题面的动画请求不改写，由分档判断。
   */
  stillStuck: boolean
}

export function parseSendMessage(body: Record<string, unknown>): ParsedSendMessage {
  const stillStuck = body.stillStuck === true
  const text = optionalText(body.text, 'TUTOR_MESSAGE_INVALID', MESSAGE_TEXT_MAX) ?? ''
  const imageId = optionalText(body.imageId, 'TUTOR_IMAGE_INVALID', 64)

  // 「还是不会」是按钮的固定载荷（拍板 #2），不带正文；其余消息必须至少有一类内容。
  if (!stillStuck && !text && !imageId) {
    throw new ProblemError(400, 'TUTOR_MESSAGE_INVALID', '请说点什么、拍张题图，或点「还是不会」')
  }
  if (stillStuck && (text || imageId)) {
    throw new ProblemError(400, 'TUTOR_MESSAGE_INVALID', '「还是不会」不能夹带其他内容')
  }
  // 独立动画句 = stillStuck 语义（拍板 #3、#15）。带题图的消息不转换：题图所在的那一轮照常处理。
  if (!stillStuck && !imageId && isAnimationOnlyRequest(text)) {
    return { text: '', imageId: null, stillStuck: true }
  }
  return { text, imageId, stillStuck }
}

/** 空串与纯空白视同缺省；超长直接 400，不截断（截断会让孩子的意思悄悄丢失）。 */
export function optionalText(raw: unknown, errorType: string, maxLength: number): string | null {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'string') throw new ProblemError(400, errorType, '字段格式无效')
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (trimmed.length > maxLength) {
    throw new ProblemError(400, errorType, `内容超过 ${maxLength} 字上限`)
  }
  return trimmed
}

/** 列表上限：会话与消息都是「一屏够用」的量，不做无限翻页。 */
export function parseLimit(raw: unknown, fallback: number, max: number): number {
  if (raw === undefined || raw === null || raw === '') return fallback
  const parsed = Number(raw)
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > max) {
    throw new ProblemError(400, 'TUTOR_INVALID_LIMIT', `limit 必须是 1–${max} 的整数`)
  }
  return parsed
}

/** 标题摘要取首条孩子消息的前 N 字，去掉换行：列表要的是一行摘要，不是全文。 */
export function summarizeTitle(text: string): string {
  const singleLine = text.replace(/\s+/g, ' ').trim()
  if (!singleLine) return '新的对话'
  return singleLine.length > SESSION_TITLE_MAX
    ? `${singleLine.slice(0, SESSION_TITLE_MAX)}...`
    : singleLine
}
