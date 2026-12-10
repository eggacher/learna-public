/**
 * 推送适配器端口（D9.3）：领域侧只说「推给这些设备、这条文案」，不感知厂商。
 * 换厂商或测试用替身只换实现；「何时推、推给谁、失败怎么重试」都不在这里。
 */
import type { NotifyPushExtras } from '@learna/contracts'

export interface PushMessage {
  /** 一次推送覆盖的多台设备（同一账号下全部未解绑设备） */
  registrationIds: string[]
  /** 横幅文案：由领域侧按固定模板拼好再交进来，适配器不改写、不个性化 */
  alert: string
  /** 点击路由等信息；不含学习细节与情绪信息（隐私纪律） */
  extras: NotifyPushExtras
}

export interface PushResult {
  ok: boolean
  /** 厂商回执 msg_id（成功时用于排障），失败为 null */
  providerMessageId: string | null
  /** 失败原因（HTTP 状态码与 errcode，或网络错误），落 outbox.lastError 并进入告警；不含回执正文 */
  error: string | null
}

export interface PushTransport {
  /** 单次推送；实现方不抛异常——失败要能被记进 outbox 而不是炸掉消费链路 */
  send(message: PushMessage): Promise<PushResult>
}

/** Nest 注入令牌 */
export const PUSH_TRANSPORT = Symbol('PUSH_TRANSPORT')
