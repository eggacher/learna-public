/**
 * 推送适配器装配：PUSH_PROVIDER=fake（缺省，替身）| jpush（真实极光 REST）。
 *
 * 选 jpush 却缺 AppKey/Master Secret 就让服务起不来——与 GRADING_PROVIDER 同一套
 * 刻意设计：宁可启动失败，也不要没配凭据却假装把提醒发出去了。
 */
import type { PushTransport } from './push-transport.port'
import { createFakePushTransport } from './providers/fake-transport'
import { createJpushTransport } from './providers/jpush-transport'

export function createPushTransportFromEnv(): PushTransport {
  const provider = (process.env.PUSH_PROVIDER ?? 'fake').toLowerCase()
  if (provider === 'fake') return createFakePushTransport()
  if (provider !== 'jpush') {
    throw new Error(`PUSH_PROVIDER 只能是 fake 或 jpush，收到：${provider}`)
  }

  const appKey = process.env.JPUSH_APP_KEY?.trim()
  const masterSecret = process.env.JPUSH_MASTER_SECRET?.trim()
  if (!appKey || !masterSecret) {
    throw new Error('PUSH_PROVIDER=jpush 时必须配置 JPUSH_APP_KEY 与 JPUSH_MASTER_SECRET')
  }
  return createJpushTransport({
    appKey,
    masterSecret,
    baseUrl: process.env.JPUSH_BASE_URL,
    apnsProduction: (process.env.JPUSH_APNS_PRODUCTION ?? 'false').toLowerCase() === 'true',
  })
}
