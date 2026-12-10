/**
 * 测试/本地替身（PUSH_PROVIDER=fake，门禁跑的就是它）：不联网、不花钱。
 *
 * 但「推给了谁」必须可断言，否则集成测试只能验到「没报错」。
 * 做法与 tutor 的本地媒体存储一致：把每次推送追加成 JSONL，测试读文件核对。
 * 只记推送元信息（设备、文案、extras、时刻），不落任何凭据。
 */
import { appendFile, mkdir } from 'node:fs/promises'
import path from 'node:path'
import type { PushMessage, PushResult, PushTransport } from '../push-transport.port'

export interface FakePushTransportOptions {
  /** 落盘目录，默认 .data/notify/push；测试用临时目录隔离 */
  dir?: string
}

export function createFakePushTransport(options: FakePushTransportOptions = {}): PushTransport {
  const dir = options.dir ?? process.env.NOTIFY_FAKE_PUSH_DIR ?? path.join('.data', 'notify', 'push')
  const file = path.join(dir, 'pushes.jsonl')
  let sequence = 0

  return {
    async send(message: PushMessage): Promise<PushResult> {
      sequence += 1
      const record = {
        at: new Date().toISOString(),
        registrationIds: message.registrationIds,
        alert: message.alert,
        extras: message.extras,
      }
      try {
        await mkdir(dir, { recursive: true })
        await appendFile(file, `${JSON.stringify(record)}\n`, 'utf8')
      } catch (error) {
        // 写不了盘就如实报失败：宁可让 outbox 重试，也不要假装推送成功
        return { ok: false, providerMessageId: null, error: `FAKE_SINK_FAILED: ${describe(error)}` }
      }
      return { ok: true, providerMessageId: `fake-${sequence}`, error: null }
    },
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : 'UNKNOWN'
}
