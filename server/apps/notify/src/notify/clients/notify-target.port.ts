/**
 * 收件人解析的注入令牌：端口与实现分开，测试可以换成桩而不必拉真实 account 服务。
 */
import type { NotifyTargetClient } from './notify-target.client'

export const NOTIFY_TARGET_CLIENT = Symbol('NOTIFY_TARGET_CLIENT')

export type { NotifyTargetClient }
